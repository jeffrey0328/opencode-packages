import { expect, test } from "bun:test"
import type { Step } from "./calc"
import { describeTurn, groupTurns, summarizeTurns, type Marker } from "./turn"

const input = (created: number): Marker => ({ kind: "input", created })
const idle = (created: number): Marker => ({ kind: "idle", created })

function step(time: Step["time"], extra: Partial<Step> = {}): Step {
  return { model: "m1", time, ...extra }
}

function done(created: number, completed: number, output: number, extra: Partial<Step> = {}): Step {
  return step(
    { created, streamed: completed, completed },
    { tokens: { input: 0, output, reasoning: 0, cache: { read: 0, write: 0 } }, ...extra },
  )
}

test("the rounds between a prompt and the idle marker are one turn", () => {
  const turns = groupTurns([done(1000, 3000, 20), done(3000, 6000, 30)], [input(0), idle(7000)])

  expect(turns).toHaveLength(1)
  expect(turns[0].startedAt).toBe(0)
  expect(turns[0].steps).toHaveLength(2)
})

test("a prompt queued during a turn joins it; the next prompt after idle starts a new one", () => {
  const turns = groupTurns(
    [done(1000, 2000, 10), done(2500, 3000, 10), done(9000, 10_000, 10)],
    [input(0), input(2000), idle(4000), input(8000), idle(11_000)],
  )

  expect(turns.map((turn) => [turn.startedAt, turn.steps.length])).toEqual([
    [0, 2],
    [8000, 1],
  ])
})

test("a conversation without idle markers ends a turn at the next prompt", () => {
  const turns = groupTurns([done(1000, 2000, 10), done(1500, 3000, 10), done(5500, 6000, 10)], [input(0), input(5000)])

  expect(turns.map((turn) => [turn.startedAt, turn.steps.length])).toEqual([
    [0, 2],
    [5000, 1],
  ])
})

test("a subagent round joins the turn that was running when it started", () => {
  const sub = done(7500, 8500, 5, { source: "explore" })
  const turns = groupTurns([done(1000, 2000, 10), done(7000, 9000, 10), sub], [input(0), idle(3000), input(6000), idle(10_000)])

  expect(turns.map((turn) => turn.steps.length)).toEqual([1, 2])
  expect(turns[1].steps).toContain(sub)
})

test("a prompt with no round yet is not a turn", () => {
  expect(groupTurns([], [input(0)])).toEqual([])
})

test("a turn's row adds up its rounds; its time runs from the prompt to the last completion", () => {
  const [turn] = groupTurns([done(1000, 3000, 20), done(3000, 6000, 30)], [input(0), idle(7000)])
  const row = describeTurn(turn, 100_000)

  expect(row).toMatchObject({
    createdAt: 0,
    running: false,
    steps: 2,
    subagents: 0,
    totalMs: 6000,
    modelMs: 5000,
    generated: 50,
    tokensPerSecond: 10,
  })
})

test("a running turn counts up to now and keeps the figures of its finished rounds", () => {
  const [turn] = groupTurns([done(1000, 3000, 20), step({ created: 3000 }, { running: true })], [input(0)])
  const row = describeTurn(turn, 9000)

  expect(row.running).toBe(true)
  expect(row.totalMs).toBe(9000)
  expect(row.generated).toBe(20)
  expect(row.phase).toEqual({ kind: "waiting" })
})

test("the turn overview counts turns, not rounds, and adds up the turn times", () => {
  const turns = groupTurns(
    [done(1000, 3000, 20), done(3000, 6000, 30), done(9000, 10_000, 10)],
    [input(0), idle(7000), input(8000), idle(11_000)],
  )
  const overview = summarizeTurns(turns, 100_000)

  expect(overview.rounds).toBe(2)
  expect(overview.running).toBe(0)
  expect(overview.generated).toBe(60)
  expect(overview.totalMs).toBe(8000)
  expect(overview.avgMs).toBe(4000)
})
