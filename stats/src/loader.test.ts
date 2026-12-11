import { expect, test } from "bun:test"
import type { SessionMessageInfo } from "@opencode/client/promise"
import {
  createRecordCache,
  familyStamp,
  followRoots,
  listRoots,
  loadConversation,
  loadConversations,
  mapLimit,
  markersFromMessages,
  stepsFromMessages,
} from "./loader"
import type { Conversation } from "./overview"

type FakeSession = {
  id: string
  parentID?: string
  agent?: string
  title?: string
  time: { created: number; updated: number; archived?: number }
}

function assistant(id: string, created: number, model: string, completed?: number): SessionMessageInfo {
  return {
    id,
    type: "assistant",
    agent: "build",
    model: { id: model, providerID: "openai" },
    time: { created, completed },
    content: [{ type: "text", text: "the answer" }],
    tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } },
  }
}

function user(id: string, created: number, text: string): SessionMessageInfo {
  return { id, type: "user", time: { created }, text }
}

// Serves each list in pages of at most `pageSize`, newest first like the server. A list longer than `limit` is returned
// in pages, linked by a numeric cursor. The session objects are read on every call, so a test can change their `time`.
function fakeClient(input: {
  sessions: FakeSession[]
  messages: Record<string, SessionMessageInfo[]>
  pageSize: number
  failing?: Set<string>
  onMessagePage?: (sessionID: string) => void
}) {
  const messageReads: string[] = []
  const childReads: (string | null | undefined)[] = []
  const rootRequests: {
    parentID?: string | null
    archived?: boolean
    order?: "desc"
    limit: number
    cursor?: string
  }[] = []

  function page<T>(items: T[], cursor: string | undefined, limit: number) {
    const start = Number(cursor ?? 0)
    const size = Math.min(limit, input.pageSize)
    const next = start + size < items.length ? String(start + size) : null

    return { data: items.slice(start, start + size), cursor: { next } }
  }

  const api = {
    message: {
      list: async (
        request: { sessionID: string; limit: number; cursor?: string },
        options: { signal?: AbortSignal },
      ) => {
        options.signal?.throwIfAborted()
        messageReads.push(request.sessionID)

        if (input.failing?.has(request.sessionID)) throw new Error(`boom ${request.sessionID}`)

        const result = page(input.messages[request.sessionID] ?? [], request.cursor, request.limit)

        input.onMessagePage?.(request.sessionID)

        return result
      },
    },
    session: {
      list: async (
        request: { parentID?: string | null; archived?: boolean; order?: "desc"; limit: number; cursor?: string },
        options: { signal?: AbortSignal },
      ) => {
        options.signal?.throwIfAborted()

        if (request.parentID === null) {
          rootRequests.push(request)

          const roots = input.sessions
            .filter((session) => session.parentID === undefined)
            .filter((session) => request.archived !== false || session.time.archived === undefined)
            .toSorted((a, b) => b.time.updated - a.time.updated)

          return page(roots, request.cursor, request.limit)
        }

        childReads.push(request.parentID)

        const children = input.sessions.filter((session) => session.parentID === request.parentID)

        return page(children, request.cursor, request.limit)
      },
    },
  }

  return { api, messageReads, childReads, rootRequests }
}

// Fresh session objects for each test, since a test may update their times.
function makeFixture() {
  const root: FakeSession = { id: "root", title: "Main", time: { created: 0, updated: 900 } }
  const child: FakeSession = { id: "child", parentID: "root", agent: "explore", time: { created: 150, updated: 400 } }
  const grandchild: FakeSession = {
    id: "grandchild",
    parentID: "child",
    title: "Deep search",
    time: { created: 220, updated: 260 },
  }
  const other: FakeSession = { id: "other", title: "Other", time: { created: 0, updated: 700 } }
  const bad: FakeSession = { id: "bad", time: { created: 0, updated: 600 } }

  return { root, child, grandchild, other, bad, sessions: [root, child, grandchild, other, bad] }
}

const messages: Record<string, SessionMessageInfo[]> = {
  root: [assistant("r2", 300, "m1", 310), user("u1", 50, "secret"), assistant("r1", 100, "m1", 120)],
  child: [assistant("c1", 200, "m2", 210)],
  grandchild: [assistant("g1", 250, "m3", 255)],
  other: [assistant("o1", 50, "m5", 60)],
}

test("messages keep only the assistant rounds, with their model, times and tokens", () => {
  const rounds = stepsFromMessages([user("u1", 10, "hello"), assistant("a1", 20, "m1", 30)], "session-a", "explore")
  expect(rounds).toEqual([
    {
      sessionID: "session-a",
      source: "explore",
      model: "m1",
      time: { created: 20, completed: 30 },
      tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } },
    },
  ])
})

test("a conversation merges every page of its sessions, descendants included, sorted by creation", async () => {
  const fixture = makeFixture()
  const client = fakeClient({ sessions: fixture.sessions, messages, pageSize: 1 })
  const conversation = await loadConversation({ api: client.api, root: fixture.root })

  expect(conversation.id).toBe("root")
  expect(conversation.title).toBe("Main")
  expect(conversation.rounds.map((round) => [round.sessionID, round.source, round.time.created])).toEqual([
    ["root", undefined, 100],
    ["child", "explore", 200],
    ["grandchild", "Deep search", 250],
    ["root", undefined, 300],
  ])
  expect(client.messageReads.filter((id) => id === "root")).toHaveLength(3)
})

test("the messages of a conversation leave no trace in its record", async () => {
  const fixture = makeFixture()
  const client = fakeClient({ sessions: fixture.sessions, messages, pageSize: 10 })
  const conversation = await loadConversation({ api: client.api, root: fixture.root })

  expect(JSON.stringify(conversation)).not.toContain("secret")
  expect(JSON.stringify(conversation)).not.toContain("the answer")
})

test("a child with no agent is labelled by its title, and the default label is subagent", async () => {
  const fixture = makeFixture()
  const untitled: FakeSession = { id: "untitled", parentID: "root", time: { created: 160, updated: 170 } }
  const client = fakeClient({ sessions: [untitled], messages: { untitled: [assistant("u", 165, "m4")] }, pageSize: 10 })
  const conversation = await loadConversation({ api: client.api, root: fixture.root })

  expect(conversation.rounds.map((round) => round.source)).toEqual(["subagent"])
})

test("a session that lists itself as a descendant is read once and the walk stops", async () => {
  const looped: FakeSession[] = [
    { id: "root", parentID: "child", time: { created: 0, updated: 900 } },
    { id: "child", parentID: "root", agent: "explore", time: { created: 150, updated: 400 } },
  ]
  const client = fakeClient({ sessions: looped, messages: { root: [assistant("r1", 100, "m1")] }, pageSize: 10 })
  const conversation = await loadConversation({ api: client.api, root: looped[0] })

  expect(client.childReads).toEqual(["root", "child"])
  expect(client.messageReads).toEqual(["root", "child"])
  expect(conversation.rounds).toHaveLength(1)
})

test("the walk reads at most 200 descendants", async () => {
  const fixture = makeFixture()
  const many: FakeSession[] = Array.from({ length: 250 }, (_, index) => ({
    id: `child-${index}`,
    parentID: "root",
    time: { created: index, updated: index },
  }))
  const client = fakeClient({ sessions: many, messages: {}, pageSize: 1000 })
  await loadConversation({ api: client.api, root: fixture.root })

  expect(new Set(client.messageReads).size).toBe(201)
})

test("the conversation's updatedAt is the newest update in the family, not only the root's", async () => {
  const fixture = makeFixture()
  fixture.child.time.updated = 1200
  const client = fakeClient({ sessions: fixture.sessions, messages, pageSize: 10 })
  const conversation = await loadConversation({ api: client.api, root: fixture.root })

  expect(conversation.updatedAt).toBe(1200)
})

test("an aborted signal rejects before any request", async () => {
  const fixture = makeFixture()
  const client = fakeClient({ sessions: fixture.sessions, messages, pageSize: 1 })
  const controller = new AbortController()
  controller.abort()

  await expect(
    loadConversation({ api: client.api, root: fixture.root, signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" })
  expect(client.messageReads).toEqual([])
  expect(client.childReads).toEqual([])
})

test("an abort during paging stops the next page request", async () => {
  const fixture = makeFixture()
  const controller = new AbortController()
  const client = fakeClient({
    sessions: [],
    messages,
    pageSize: 1,
    onMessagePage: () => controller.abort(),
  })

  await expect(
    loadConversation({ api: client.api, root: fixture.root, signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" })
  expect(client.messageReads).toEqual(["root"])
})

test("the family stamp changes with the root, a member's update, or membership, and not with order", () => {
  const root = { id: "root", time: { updated: 900 } }
  const a = { id: "a", time: { updated: 400 } }
  const b = { id: "b", time: { updated: 500 } }
  const stamp = familyStamp(root, [a, b])

  expect(familyStamp(root, [b, a])).toBe(stamp)
  expect(familyStamp({ id: "root", time: { updated: 901 } }, [a, b])).not.toBe(stamp)
  expect(familyStamp(root, [a, { id: "b", time: { updated: 501 } }])).not.toBe(stamp)
  expect(familyStamp(root, [a])).not.toBe(stamp)
})

test("a refresh with nothing changed reads no messages and lists each family once", async () => {
  const fixture = makeFixture()
  const client = fakeClient({ sessions: fixture.sessions, messages, pageSize: 10 })
  const cache = createRecordCache()
  const roots = [fixture.root, fixture.other]

  const first = await loadConversations({ api: client.api, roots, cache })
  const readsBefore = client.messageReads.length
  const childReadsBefore = client.childReads.length
  const second = await loadConversations({ api: client.api, roots, cache })

  expect(first.conversations.map((conversation) => conversation.id)).toEqual(["root", "other"])
  expect(readsBefore).toBe(4)
  expect(client.messageReads.length).toBe(readsBefore)
  expect(client.childReads.length - childReadsBefore).toBe(4)
  expect(second.conversations[0]).toBe(first.conversations[0])
})

test("a subagent's update re-reads its conversation and leaves the other conversations cached", async () => {
  const fixture = makeFixture()
  const client = fakeClient({ sessions: fixture.sessions, messages, pageSize: 10 })
  const cache = createRecordCache()
  const roots = [fixture.root, fixture.other]

  await loadConversations({ api: client.api, roots, cache })
  fixture.child.time.updated = 1000

  const readsBefore = client.messageReads.length
  const again = await loadConversations({ api: client.api, roots, cache })

  expect(client.messageReads.slice(readsBefore).toSorted()).toEqual(["child", "grandchild", "root"])
  expect(again.conversations.map((conversation) => [conversation.id, conversation.updatedAt])).toEqual([
    ["root", 1000],
    ["other", 700],
  ])
})

test("a root that fails is recorded, and the other roots still load", async () => {
  const fixture = makeFixture()
  const client = fakeClient({ sessions: fixture.sessions, messages, pageSize: 10, failing: new Set(["bad"]) })
  const result = await loadConversations({
    api: client.api,
    roots: [fixture.root, fixture.bad, fixture.other],
    cache: createRecordCache(),
  })

  expect(result.conversations.map((conversation) => conversation.id)).toEqual(["root", "other"])
  expect(result.failed.map((failure) => failure.id)).toEqual(["bad"])
  expect(result.failed[0].error).toEqual(new Error("boom bad"))
  expect(result.aborted).toBe(false)
})

test("the callbacks run once per finished root in order, and progress ends at total", async () => {
  const fixture = makeFixture()
  const client = fakeClient({ sessions: fixture.sessions, messages, pageSize: 10, failing: new Set(["bad"]) })
  const finished: string[] = []
  const progress: { done: number; total: number }[] = []

  await loadConversations({
    api: client.api,
    roots: [fixture.root, fixture.bad, fixture.other],
    cache: createRecordCache(),
    limit: 1,
    onConversation: (conversation) => finished.push(conversation.id),
    onProgress: (value) => progress.push(value),
  })

  expect(finished).toEqual(["root", "other"])
  expect(progress).toEqual([
    { done: 1, total: 3 },
    { done: 2, total: 3 },
    { done: 3, total: 3 },
  ])
})

test("an aborted signal starts nothing and reports aborted", async () => {
  const fixture = makeFixture()
  const client = fakeClient({ sessions: fixture.sessions, messages, pageSize: 10 })
  const controller = new AbortController()
  controller.abort()

  const result = await loadConversations({
    api: client.api,
    roots: [fixture.root, fixture.other],
    cache: createRecordCache(),
    signal: controller.signal,
  })

  expect(result).toEqual({ conversations: [], failed: [], aborted: true })
  expect(client.messageReads).toEqual([])
  expect(client.childReads).toEqual([])
})

test("an abort in the middle keeps the finished conversations and reports aborted", async () => {
  const fixture = makeFixture()
  const controller = new AbortController()
  const client = fakeClient({
    sessions: fixture.sessions,
    messages,
    pageSize: 10,
    onMessagePage: (sessionID) => {
      if (sessionID === "root") controller.abort()
    },
  })

  const result = await loadConversations({
    api: client.api,
    roots: [fixture.other, fixture.root, fixture.bad],
    cache: createRecordCache(),
    limit: 1,
    signal: controller.signal,
  })

  expect(result.conversations.map((conversation) => conversation.id)).toEqual(["other"])
  expect(result.failed).toEqual([])
  expect(result.aborted).toBe(true)
  expect(client.messageReads).not.toContain("bad")
})

test("a failed root is not cached, and the next run reads it while the loaded ones hit the cache", async () => {
  const fixture = makeFixture()
  const failing = new Set(["bad"])
  const client = fakeClient({ sessions: fixture.sessions, messages, pageSize: 10, failing })
  const cache = createRecordCache()
  const roots = [fixture.root, fixture.bad, fixture.other]

  await loadConversations({ api: client.api, roots, cache })
  failing.delete("bad")

  const readsBefore = client.messageReads.length
  const retry = await loadConversations({ api: client.api, roots, cache })

  expect(client.messageReads.slice(readsBefore)).toEqual(["bad"])
  expect(retry.conversations.map((conversation) => conversation.id)).toEqual(["root", "bad", "other"])
  expect(retry.failed).toEqual([])
})

test("a root page asks the server for unarchived roots only, newest first, with the cursor", async () => {
  const client = fakeClient({ sessions: [], messages: {}, pageSize: 10 })

  await listRoots(client.api, { limit: 50, cursor: "7" })

  expect(client.rootRequests).toEqual([{ parentID: null, archived: false, order: "desc", limit: 50, cursor: "7" }])
})

test("following roots reads every page, never returns subagents or archived roots, and reports no next page at the end", async () => {
  const sessions: FakeSession[] = [
    { id: "a", time: { created: 0, updated: 100 } },
    { id: "b", time: { created: 0, updated: 500 } },
    { id: "c", time: { created: 0, updated: 300, archived: 9 } },
    { id: "sub", parentID: "b", time: { created: 0, updated: 900 } },
    { id: "d", time: { created: 0, updated: 200 } },
    { id: "e", time: { created: 0, updated: 50 } },
  ]
  const client = fakeClient({ sessions, messages: {}, pageSize: 2 })
  const seen: string[] = []

  const result = await followRoots({
    api: client.api,
    limit: 200,
    onPage: (roots) => {
      seen.push(...roots.map((root) => root.id))
    },
  })

  expect(seen).toEqual(["b", "d", "a", "e"])
  expect(result.next).toBeUndefined()
  expect(client.rootRequests.map((request) => request.cursor)).toEqual([undefined, "2"])
})

test("following roots for a number of pages stops there and returns the cursor of the next page", async () => {
  const sessions: FakeSession[] = [
    { id: "a", time: { created: 0, updated: 100 } },
    { id: "b", time: { created: 0, updated: 500 } },
    { id: "c", time: { created: 0, updated: 300 } },
  ]
  const client = fakeClient({ sessions, messages: {}, pageSize: 2 })
  const seen: string[] = []

  const result = await followRoots({
    api: client.api,
    limit: 2,
    pages: 1,
    onPage: (roots) => {
      seen.push(...roots.map((root) => root.id))
    },
  })

  expect(seen).toEqual(["b", "c"])
  expect(result.next).toBe("2")
  expect(client.rootRequests).toHaveLength(1)
})

test("aborting while a page is handled requests no further page and resolves without an error", async () => {
  const sessions: FakeSession[] = [
    { id: "a", time: { created: 0, updated: 100 } },
    { id: "b", time: { created: 0, updated: 500 } },
    { id: "c", time: { created: 0, updated: 300 } },
  ]
  const client = fakeClient({ sessions, messages: {}, pageSize: 1 })
  const controller = new AbortController()
  let pages = 0

  await followRoots({
    api: client.api,
    limit: 1,
    signal: controller.signal,
    onPage: () => {
      pages += 1
      controller.abort()
    },
  })

  expect(pages).toBe(1)
  expect(client.rootRequests).toHaveLength(1)
})

test("map with a limit keeps the input order and never runs more than the limit at once", async () => {
  let inFlight = 0
  let peak = 0
  const results = await mapLimit([0, 1, 2, 3, 4, 5], 2, async (item) => {
    inFlight += 1
    peak = Math.max(peak, inFlight)
    for (let tick = 0; tick < 5 - item; tick++) await Promise.resolve()
    inFlight -= 1
    return item * 10
  })

  expect(results).toEqual([0, 10, 20, 30, 40, 50])
  expect(peak).toBe(2)
})

test("map with a limit over no items returns nothing", async () => {
  expect(await mapLimit([], 4, async (item: number) => item)).toEqual([])
})

test("an abort stops new work, and the results finished so far are returned in input order", async () => {
  const controller = new AbortController()
  const started: number[] = []
  const results = await mapLimit(
    [0, 1, 2, 3, 4],
    1,
    async (item) => {
      started.push(item)
      if (item === 2) controller.abort()
      return item
    },
    controller.signal,
  )

  expect(started).toEqual([0, 1, 2])
  expect(results).toEqual([0, 1, 2])
})

test("a map that starts already aborted runs nothing and returns nothing", async () => {
  const controller = new AbortController()
  controller.abort()
  const started: number[] = []
  const results = await mapLimit([0, 1], 2, async (item) => started.push(item), controller.signal)

  expect(started).toEqual([])
  expect(results).toEqual([])
})

test("the record cache returns a conversation only while its stamp matches", () => {
  const conversation: Conversation = { id: "root", updatedAt: 900, markers: [], rounds: [] }
  const cache = createRecordCache()

  expect(cache.get("root", "900")).toBeUndefined()

  cache.set(conversation, "900")

  expect(cache.get("root", "900")).toBe(conversation)
  expect(cache.get("root", "901")).toBeUndefined()
  expect(createRecordCache().get("root", "900")).toBeUndefined()
})

test("a conversation's prompts become markers, and a subagent's do not", () => {
  expect(markersFromMessages([user("u1", 10, "hello"), assistant("a1", 20, "m1", 30)])).toEqual([
    { kind: "input", created: 10 },
  ])
})
