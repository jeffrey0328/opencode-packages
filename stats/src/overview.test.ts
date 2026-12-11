import { expect, test } from "bun:test"
import type { Tokens } from "./calc"
import { conversationRow, orderConversations, overviewOf, roundRows, type Conversation } from "./overview"

function tokens(input: Partial<Tokens> & { read?: number; write?: number } = {}): Tokens {
  return {
    input: input.input ?? 0,
    output: input.output ?? 0,
    reasoning: input.reasoning ?? 0,
    cache: { read: input.read ?? 0, write: input.write ?? 0 },
  }
}

// A: two root rounds of model m1 and one subagent round of model m2.
// Round 1: 8s model + 2s tools, 200 generated, 100 input, 300 read: 25 tok/s.
// Subagent: 2s, 40 generated, 10 input, 90 read: 20 tok/s.
// Round 2: 5s, 150 generated (100 output + 50 reasoning), 50 input, 50 write: 30 tok/s.
// Finished rounds: 390 generated over 15s of model time = 26 tok/s.
const conversationA: Conversation = {
  id: "conversation-0123456789",
  updatedAt: 30_000,
  markers: [
    { kind: "input", created: 0 },
    { kind: "idle", created: 15_000 },
    { kind: "input", created: 19_000 },
    { kind: "idle", created: 26_000 },
  ],
  rounds: [
    {
      sessionID: "root",
      model: "m1",
      time: { created: 0, streamed: 8000, completed: 10_000 },
      tokens: tokens({ input: 100, output: 200, read: 300 }),
    },
    {
      sessionID: "child",
      source: "explore",
      model: "m2",
      time: { created: 12_000, completed: 14_000 },
      tokens: tokens({ input: 10, output: 40, read: 90 }),
    },
    {
      sessionID: "root",
      model: "m1",
      time: { created: 20_000, completed: 25_000 },
      tokens: tokens({ input: 50, output: 100, reasoning: 50, write: 50 }),
    },
  ],
}

// B: one running round (no completed, no tokens) and one finished round with 10 output tokens over 2s.
const conversationB: Conversation = {
  id: "ses_b",
  updatedAt: 5000,
  markers: [
    { kind: "input", created: 1000 },
    { kind: "input", created: 2000 },
  ],
  rounds: [
    { sessionID: "root", model: "m3", time: { created: 1000 } },
    { sessionID: "root", model: "m3", time: { created: 2000, completed: 4000 }, tokens: tokens({ output: 10 }) },
  ],
}

const empty: Conversation = { id: "empty", updatedAt: 1, markers: [], rounds: [] }

const now = 100_000

test("a conversation row counts turns, with subagent rounds inside the turn that started them", () => {
  expect(conversationRow(conversationA, now)).toEqual({
    id: "conversation-0123456789",
    shortID: "23456789",
    lastActive: 30_000,
    model: "m1 +1",
    rounds: 2,
    subRounds: 1,
    tokensPerSecond: 26,
    totalMs: 20_000,
    modelMs: 15_000,
    toolMs: 2000,
    input: 160,
    generated: 390,
    cacheRead: 390,
    cacheWrite: 50,
    hitRate: 0.65,
  })
})

test("a running round counts in rounds and time but not in tokens or rate", () => {
  expect(conversationRow(conversationB, now)).toEqual({
    id: "ses_b",
    shortID: "ses_b",
    lastActive: 5000,
    model: "m3",
    rounds: 2,
    subRounds: 0,
    tokensPerSecond: 5,
    totalMs: 101_000,
    modelMs: 101_000,
    toolMs: 0,
    input: 0,
    generated: 10,
    cacheRead: 0,
    cacheWrite: 0,
    hitRate: undefined,
  })
})

test("a conversation with no rounds has no model, rate or hit rate", () => {
  const row = conversationRow(empty, now)
  expect(row.model).toBeUndefined()
  expect(row.rounds).toBe(0)
  expect(row.tokensPerSecond).toBeUndefined()
  expect(row.hitRate).toBeUndefined()
  expect(row.totalMs).toBe(0)
})

test("the model label is the most used model, with a count of the other distinct models", () => {
  const twoModels: Conversation = {
    id: "two",
    updatedAt: 0,
    markers: [],
    rounds: [
      { sessionID: "two", model: "m2", time: { created: 1 } },
      { sessionID: "two", model: "m1", time: { created: 2 } },
      { sessionID: "two", model: "m1", time: { created: 3 } },
    ],
  }
  expect(conversationRow(twoModels, now).model).toBe("m1 +1")
})

test("a tie in the model count goes to the model used first", () => {
  const tied: Conversation = {
    id: "tied",
    updatedAt: 0,
    markers: [],
    rounds: [
      { sessionID: "tied", model: "m2", time: { created: 1 } },
      { sessionID: "tied", model: "m1", time: { created: 2 } },
    ],
  }
  expect(conversationRow(tied, now).model).toBe("m2 +1")
})

test("turn rows are newest first across conversations, with the conversation's short id", () => {
  const rows = roundRows([conversationA, conversationB], now)
  expect(rows.map((row) => row.createdAt)).toEqual([19_000, 2000, 1000, 0])
  expect(rows[3]).toMatchObject({
    conversationID: "conversation-0123456789",
    shortID: "23456789",
    model: "m1",
    steps: 2,
    subagents: 1,
    tokensPerSecond: 24,
    totalMs: 14_000,
    modelMs: 10_000,
    toolMs: 2000,
    input: 110,
    generated: 240,
    cacheRead: 390,
  })
})

test("a round without completed has no tokens, rate or hit rate", () => {
  const running = roundRows([conversationB], now).at(1)
  expect(running?.running).toBe(true)
  expect(running?.totalMs).toBe(99_000)
  expect(running?.tokensPerSecond).toBeUndefined()
  expect(running?.generated).toBeUndefined()
})

test("the overview of all conversations is the summary of all their rounds", () => {
  const overview = overviewOf([conversationA, conversationB], now)
  expect(overview.conversations).toBe(2)
  expect(overview.rounds).toBe(4)
  expect(overview.running).toBe(1)
  expect(overview.subRounds).toBe(1)
  expect(overview.input).toBe(160)
  expect(overview.generated).toBe(400)
  expect(overview.hitRate).toBeCloseTo(0.65)
  expect(overview.tokensPerSecond).toBeCloseTo(400 / 17)
  expect(overview.totalMs).toBe(121_000)
  expect(overview.avgMs).toBe(30_250)
})

test("empty input has no rows, no rate and no average", () => {
  expect(roundRows([], now)).toEqual([])
  expect(orderConversations([])).toEqual([])
  expect(overviewOf([], now)).toMatchObject({
    conversations: 0,
    rounds: 0,
    totalMs: 0,
    tokensPerSecond: undefined,
    avgMs: undefined,
  })
})

test("conversations are ordered by their last activity, newest first", () => {
  const ordered = orderConversations([conversationB, empty, conversationA])
  expect(ordered.map((conversation) => conversation.id)).toEqual(["conversation-0123456789", "ses_b", "empty"])
})

test("a conversation with only a running round has no token figures, as its round shows none", () => {
  const running: Conversation = {
    id: "conversation-running1",
    updatedAt: 5_000,
    markers: [{ kind: "input", created: 1_000 }],
    rounds: [{ sessionID: "root", model: "m1", time: { created: 1_000 } }],
  }
  const row = conversationRow(running, 4_000)

  expect(row.rounds).toBe(1)
  expect(row.totalMs).toBe(3000)
  expect(row.input).toBeUndefined()
  expect(row.generated).toBeUndefined()
  expect(row.cacheRead).toBeUndefined()
  expect(row.cacheWrite).toBeUndefined()
  expect(row.hitRate).toBeUndefined()
  expect(row.tokensPerSecond).toBeUndefined()
})

test("a conversation with no rounds has no token figures and no rate", () => {
  const row = conversationRow({ id: "conversation-empty000", updatedAt: 0, markers: [], rounds: [] }, 0)

  expect(row.rounds).toBe(0)
  expect(row.input).toBeUndefined()
  expect(row.generated).toBeUndefined()
  expect(row.cacheRead).toBeUndefined()
  expect(row.cacheWrite).toBeUndefined()
  expect(row.hitRate).toBeUndefined()
  expect(row.tokensPerSecond).toBeUndefined()
})

test("a conversation with a finished round reports its token totals alongside a running one", () => {
  const mixed: Conversation = {
    id: "conversation-mixed0000",
    updatedAt: 10_000,
    markers: [
      { kind: "input", created: 0 },
      { kind: "input", created: 5000 },
    ],
    rounds: [
      {
        sessionID: "root",
        model: "m1",
        time: { created: 0, completed: 4000 },
        tokens: tokens({ input: 100, output: 40 }),
      },
      { sessionID: "root", model: "m1", time: { created: 5000 } },
    ],
  }
  const row = conversationRow(mixed, 9000)

  expect(row.input).toBe(100)
  expect(row.generated).toBe(40)
  expect(row.cacheRead).toBe(0)
  expect(row.cacheWrite).toBe(0)
})
