import type { SessionMessageInfo } from "@opencode/client/promise"
import type { Conversation, Round } from "./overview"
import type { Marker } from "./turn"

const pageLimit = 200
// Caps the subagents read per conversation across the whole tree, not per page. A conversation with more is cut short.
const descendantCap = 200
const readConcurrency = 4

type Member = { id: string; time: { updated: number } }

export type Root = Member & { title?: string }

type Child = Member & { agent?: string; title?: string }

type Page<T> = { data: T[]; cursor: { next?: string | null } }

type Api = {
  message: {
    list: (
      input: { sessionID: string; limit: number; cursor?: string },
      options: { signal?: AbortSignal },
    ) => Promise<Page<SessionMessageInfo>>
  }
  session: {
    list: (
      input: { parentID?: string | null; archived?: boolean; order: "desc"; limit: number; cursor?: string },
      options: { signal?: AbortSignal },
    ) => Promise<Page<Child>>
  }
}

export function stepsFromMessages(
  messages: readonly SessionMessageInfo[],
  sessionID: string,
  source?: string,
): Round[] {
  return messages.flatMap((message) => {
    if (message.type !== "assistant") return []

    return [{ sessionID, source, model: message.model.id, time: message.time, tokens: message.tokens }]
  })
}

export function markersFromMessages(messages: readonly SessionMessageInfo[]): Marker[] {
  return messages.flatMap((message): Marker[] => {
    if (message.type === "user" || message.type === "synthetic") return [{ kind: "input", created: message.time.created }]
    if (message.type === "idle") return [{ kind: "idle", created: message.time.created }]

    return []
  })
}

// One page of the server's root conversations, newest first, across every project: no subagents, no archived sessions.
export async function listRoots(api: Api, input: { limit: number; cursor?: string; signal?: AbortSignal }) {
  const page = await api.session.list(
    { parentID: null, archived: false, order: "desc", limit: input.limit, cursor: input.cursor },
    { signal: input.signal },
  )

  return { roots: page.data, next: page.cursor.next ?? undefined }
}

// Reads up to `pages` pages from `cursor`, handing each page's roots to `onPage` before the next page is requested.
// Returns the cursor of the first unread page, or nothing when the server has no more. When `signal` aborts, no
// further page is requested and the call resolves without an error.
export async function followRoots(input: {
  api: Api
  limit: number
  cursor?: string
  pages?: number
  signal?: AbortSignal
  onPage: (roots: Root[]) => void | Promise<void>
}): Promise<{ next?: string }> {
  const signal = input.signal
  let cursor = input.cursor
  let read = 0

  while (signal?.aborted !== true) {
    const page = await listRoots(input.api, { limit: input.limit, cursor, signal })

    read += 1
    cursor = page.next
    await input.onPage(page.roots)

    if (cursor === undefined || read === input.pages) break
  }

  return { next: cursor }
}

// Runs `work` for every item, at most `limit` at a time, and returns the results in input order.
// When `signal` aborts, no new item starts; the results already finished are returned in input order and the
// rest are left out, so the array may be shorter than `items`. In-flight work runs to its end.
// A rejected `work` rejects the call; the other workers keep going until the items run out.
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const finished = new Map<number, R>()
  let next = 0

  const run = async () => {
    while (next < items.length && signal?.aborted !== true) {
      const index = next++
      finished.set(index, await work(items[index]))
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))

  return [...finished].toSorted(([a], [b]) => a - b).map(([, value]) => value)
}

// The root's `time.updated` and each member's `id:updated`, sorted. It changes when any of them is updated or when a
// member joins or leaves the family, because a subagent's activity does not bump the root's own `time.updated`.
export function familyStamp(root: Member, children: readonly Member[]) {
  const members = children.map((child) => `${child.id}:${child.time.updated}`).toSorted()

  return [`${root.time.updated}`, ...members].join("|")
}

// A cache owned by the caller. An entry is valid only while the family stamp of its root is unchanged.
export function createRecordCache() {
  const records = new Map<string, { stamp: string; conversation: Conversation }>()

  return {
    get(sessionID: string, stamp: string) {
      const record = records.get(sessionID)

      if (record?.stamp !== stamp) return undefined

      return record.conversation
    },
    set(conversation: Conversation, stamp: string) {
      records.set(conversation.id, { stamp, conversation })
    },
  }
}

// Loads one root and its subagent tree. Pass `children` when the family is already listed; otherwise it is listed here.
// Rejects with the abort reason when `signal` aborts, and never returns a partial conversation.
export async function loadConversation(input: {
  api: Api
  root: Root
  children?: readonly Child[]
  signal?: AbortSignal
}): Promise<Conversation> {
  const signal = input.signal
  const children = input.children ?? (await listFamily(input.api, input.root.id, signal))
  const sessions = [
    { id: input.root.id, source: undefined },
    ...children.map((child) => ({ id: child.id, source: child.agent ?? child.title ?? "subagent" })),
  ]
  const reads = await mapLimit(
    sessions,
    readConcurrency,
    (session) => readMessages(input.api, session.id, session.source, signal),
    signal,
  )

  signal?.throwIfAborted()

  return {
    id: input.root.id,
    title: input.root.title,
    updatedAt: Math.max(input.root.time.updated, ...children.map((child) => child.time.updated)),
    rounds: reads.flatMap((read) => read.rounds).toSorted((a, b) => a.time.created - b.time.created),
    markers: reads.flatMap((read) => read.markers),
  }
}

export type Failure = { id: string; error: unknown }

export type LoadResult = { conversations: Conversation[]; failed: Failure[]; aborted: boolean }

// Loads the roots in order, at most `limit` at a time. A root that fails is recorded and the others still load. A
// root whose family stamp matches the cache is reused without reading its messages. Only completed roots reach the
// cache. `aborted` is true when some root was neither loaded nor failed.
export async function loadConversations(input: {
  api: Api
  roots: readonly Root[]
  cache: RecordCache
  signal?: AbortSignal
  limit?: number
  onConversation?: (conversation: Conversation) => void
  onProgress?: (progress: { done: number; total: number }) => void
}): Promise<LoadResult> {
  const signal = input.signal
  const total = input.roots.length
  let done = 0

  const outcomes = await mapLimit(
    input.roots,
    input.limit ?? 4,
    async (root) => {
      const outcome = await loadRoot(input, root).then(
        (conversation): Outcome => ({ kind: "loaded", conversation }),
        (error: unknown): Outcome =>
          signal?.aborted === true ? { kind: "aborted" } : { kind: "failed", id: root.id, error },
      )

      if (outcome.kind === "aborted") return outcome

      done += 1
      input.onProgress?.({ done, total })

      if (outcome.kind === "loaded") input.onConversation?.(outcome.conversation)

      return outcome
    },
    signal,
  )

  const conversations = outcomes.flatMap((outcome) => (outcome.kind === "loaded" ? [outcome.conversation] : []))
  const failed = outcomes.flatMap((outcome) =>
    outcome.kind === "failed" ? [{ id: outcome.id, error: outcome.error }] : [],
  )

  return { conversations, failed, aborted: conversations.length + failed.length < total }
}

type RecordCache = ReturnType<typeof createRecordCache>

type Outcome =
  | { kind: "loaded"; conversation: Conversation }
  | { kind: "failed"; id: string; error: unknown }
  | { kind: "aborted" }

async function loadRoot(input: { api: Api; cache: RecordCache; signal?: AbortSignal }, root: Root) {
  const children = await listFamily(input.api, root.id, input.signal)
  const stamp = familyStamp(root, children)
  const cached = input.cache.get(root.id, stamp)

  if (cached !== undefined) return cached

  const conversation = await loadConversation({ api: input.api, root, children, signal: input.signal })

  input.cache.set(conversation, stamp)

  return conversation
}

// Lists every subagent under `rootID`. Breadth first over the parent links. The seen set stops a parent cycle from
// looping forever, and the walk stops once `descendantCap` descendants are found.
export async function listFamily(api: Api, rootID: string, signal?: AbortSignal) {
  const seen = new Set([rootID])
  const found: Child[] = []
  let parentIDs = [rootID]

  while (parentIDs.length > 0 && found.length < descendantCap) {
    const pages = await mapLimit(parentIDs, readConcurrency, (parentID) => listChildren(api, parentID, signal), signal)

    signal?.throwIfAborted()
    parentIDs = []

    pages.flat().forEach((child) => {
      if (seen.has(child.id) || found.length >= descendantCap) return

      seen.add(child.id)
      found.push(child)
      parentIDs.push(child.id)
    })
  }

  return found
}

async function listChildren(api: Api, parentID: string, signal?: AbortSignal) {
  const children: Child[] = []
  let cursor: string | undefined

  do {
    signal?.throwIfAborted()

    const page = await api.session.list({ parentID, order: "desc", limit: pageLimit, cursor }, { signal })

    children.push(...page.data)
    cursor = page.cursor.next ?? undefined
  } while (cursor !== undefined && children.length < descendantCap)

  return children
}

async function readMessages(api: Api, sessionID: string, source: string | undefined, signal?: AbortSignal) {
  const rounds: Round[] = []
  const markers: Marker[] = []
  let cursor: string | undefined

  do {
    signal?.throwIfAborted()

    const page = await api.message.list({ sessionID, limit: pageLimit, cursor }, { signal })

    rounds.push(...stepsFromMessages(page.data, sessionID, source))
    // Only the conversation itself has turns; a subagent's prompt belongs to the turn that started it.
    if (source === undefined) markers.push(...markersFromMessages(page.data))
    cursor = page.cursor.next ?? undefined
  } while (cursor !== undefined)

  return { rounds, markers }
}
