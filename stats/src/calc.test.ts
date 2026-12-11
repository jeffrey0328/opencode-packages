import { expect, test } from "bun:test"
import {
  cacheHitRate,
  describeStep,
  formatDuration,
  phaseOf,
  summarize,
  tokensPerSecond,
  type Activity,
  type Step,
  type Tokens,
} from "./calc"

function tokens(input: Partial<Tokens> & { read?: number; write?: number } = {}): Tokens {
  return {
    input: input.input ?? 0,
    output: input.output ?? 0,
    reasoning: input.reasoning ?? 0,
    cache: { read: input.read ?? 0, write: input.write ?? 0 },
  }
}

function step(time: Step["time"], extra: Partial<Pick<Step, "tokens" | "running" | "activity" | "source">> = {}): Step {
  return { model: "model", time, ...extra }
}

function activity(extra: Partial<Activity> = {}): Activity {
  return { runningTools: [], ...extra }
}

test("cache hit rate is undefined when the prompt is empty", () => {
  expect(cacheHitRate(tokens())).toBeUndefined()
})

test("cache hit rate divides cache reads by input plus cache reads and writes", () => {
  expect(cacheHitRate(tokens({ input: 100, read: 300, write: 100 }))).toBeCloseTo(0.6)
})

test("a finished round splits its time into model time and tool time", () => {
  const done = step({ created: 1000, streamed: 66_000, completed: 70_000 }, { tokens: tokens({ output: 100 }) })
  const row = describeStep(done, 999_999)
  expect(row.totalMs).toBe(69_000)
  expect(row.modelMs).toBe(65_000)
  expect(row.toolMs).toBe(4_000)
})

test("a finished round without a streamed time has no tool time", () => {
  const done = step({ created: 0, completed: 30_000 }, { tokens: tokens({ output: 100 }) })
  const row = describeStep(done, 999_999)
  expect(row.totalMs).toBe(30_000)
  expect(row.modelMs).toBe(30_000)
  expect(row.toolMs).toBe(0)
})

test("a running round with a streamed time stops model time at streamed and counts tool time up to now", () => {
  const live = step({ created: 0, streamed: 10_000 }, { running: true })
  const row = describeStep(live, 25_000)
  expect(row.totalMs).toBe(25_000)
  expect(row.modelMs).toBe(10_000)
  expect(row.toolMs).toBe(15_000)
})

test("a running round without a streamed time is all model time", () => {
  const live = step({ created: 0 }, { running: true })
  const row = describeStep(live, 12_000)
  expect(row.totalMs).toBe(12_000)
  expect(row.modelMs).toBe(12_000)
  expect(row.toolMs).toBe(0)
})

test("a running round has its times and phase but no tokens", () => {
  const live = step({ created: 0, streamed: 10_000 }, { running: true, activity: activity({ runningTools: ["bash"] }) })
  const row = describeStep(live, 25_000)
  expect(row.totalMs).toBe(25_000)
  expect(row.modelMs).toBe(10_000)
  expect(row.toolMs).toBe(15_000)
  expect(row.phase).toEqual({ kind: "tool", name: "bash", more: 0 })
  expect(row.generated).toBeUndefined()
  expect(row.tokensPerSecond).toBeUndefined()
  expect(row.input).toBeUndefined()
  expect(row.cacheRead).toBeUndefined()
  expect(row.hitRate).toBeUndefined()
})

test("round rate is generated tokens over model time", () => {
  const done = step({ created: 0, completed: 65_000 }, { tokens: tokens({ output: 1500, reasoning: 155 }) })
  const row = describeStep(done, 999_999)
  expect(row.generated).toBe(1655)
  expect(row.tokensPerSecond).toBeCloseTo(25.46, 2)
})

test("a stuck round, not running and never completed, has no total time and no phase", () => {
  const stuck = step({ created: 0 }, { running: false })
  const row = describeStep(stuck, 5000)
  expect(row.running).toBe(false)
  expect(row.totalMs).toBeUndefined()
  expect(row.phase).toBeUndefined()
  expect(row.generated).toBeUndefined()
  expect(row.tokensPerSecond).toBeUndefined()
})

test("a finished round has no phase", () => {
  const done = step({ created: 0, completed: 3000 }, { tokens: tokens({ output: 10 }) })
  expect(describeStep(done, 3000).phase).toBeUndefined()
})

test("a running round with one executing tool shows that tool and no others", () => {
  const live = step({ created: 0, streamed: 1000 }, { running: true, activity: activity({ runningTools: ["bash"] }) })
  expect(phaseOf(live)).toEqual({ kind: "tool", name: "bash", more: 0 })
})

test("two executing tools show the last one and count the other as more", () => {
  const live = step(
    { created: 0, streamed: 1000 },
    { running: true, activity: activity({ runningTools: ["bash", "read"] }) },
  )
  expect(phaseOf(live)).toEqual({ kind: "tool", name: "read", more: 1 })
})

test("a round with no parts before its first token is waiting for the model", () => {
  const live = step({ created: 0 }, { running: true, activity: activity() })
  expect(phaseOf(live)).toEqual({ kind: "waiting" })
})

test("a round with a first token but no part yet is writing, not waiting", () => {
  const live = step({ created: 0, firstToken: 500 }, { running: true })
  expect(phaseOf(live)).toEqual({ kind: "writing" })
})

test("an open reasoning part is reasoning, and a finished one is writing", () => {
  const open = step(
    { created: 0, firstToken: 500 },
    { running: true, activity: activity({ last: { kind: "reasoning", done: false } }) },
  )
  const closed = step(
    { created: 0, firstToken: 500 },
    { running: true, activity: activity({ last: { kind: "reasoning", done: true } }) },
  )
  expect(phaseOf(open)).toEqual({ kind: "reasoning" })
  expect(phaseOf(closed)).toEqual({ kind: "writing" })
})

test("a last text part while the output streams is writing", () => {
  const live = step({ created: 0, firstToken: 500 }, { running: true, activity: activity({ last: { kind: "text" } }) })
  expect(phaseOf(live)).toEqual({ kind: "writing" })
})

test("a tool still streaming its input is preparing the tool", () => {
  const live = step(
    { created: 0, firstToken: 500 },
    { running: true, activity: activity({ last: { kind: "tool", name: "edit", status: "streaming" } }) },
  )
  expect(phaseOf(live)).toEqual({ kind: "toolInput", name: "edit" })
})

test("a retry beats an executing tool and every streaming state", () => {
  const live = step(
    { created: 0, firstToken: 500 },
    {
      running: true,
      activity: activity({
        last: { kind: "tool", name: "edit", status: "streaming" },
        runningTools: ["bash"],
        retry: 2,
      }),
    },
  )
  expect(phaseOf(live)).toEqual({ kind: "retry", attempt: 2 })
})

test("an executing tool beats a tool still streaming its input", () => {
  const live = step(
    { created: 0, firstToken: 500 },
    {
      running: true,
      activity: activity({ last: { kind: "tool", name: "edit", status: "streaming" }, runningTools: ["bash"] }),
    },
  )
  expect(phaseOf(live)).toEqual({ kind: "tool", name: "bash", more: 0 })
})

test("an executing tool beats finishing once the output has streamed", () => {
  const live = step(
    { created: 0, firstToken: 500, streamed: 900 },
    { running: true, activity: activity({ runningTools: ["bash"] }) },
  )
  expect(phaseOf(live)).toEqual({ kind: "tool", name: "bash", more: 0 })
})

test("a round whose output has streamed and that runs no tool is finishing", () => {
  const live = step(
    { created: 0, firstToken: 500, streamed: 900 },
    { running: true, activity: activity({ last: { kind: "text" } }) },
  )
  expect(phaseOf(live)).toEqual({ kind: "finishing" })
})

test("the subagent round counts in the sums like the conversation's own, and in subRounds", () => {
  const own = step({ created: 0, completed: 30_000 }, { tokens: tokens({ output: 300 }) })
  const subagent = step(
    { created: 0, completed: 65_000 },
    { source: "explore", tokens: tokens({ input: 1000, output: 1000, reasoning: 655 }) },
  )

  const overview = summarize([own, subagent], 999_999)
  expect(overview.rounds).toBe(2)
  expect(overview.subRounds).toBe(1)
  expect(overview.generated).toBe(1955)
  expect(overview.input).toBe(1000)
  expect(overview.totalMs).toBe(95_000)
  expect(overview.tokensPerSecond).toBeCloseTo(1955 / 95, 2)
})

test("describeStep passes the subagent's label through, and a conversation round has none", () => {
  const subagent = describeStep(step({ created: 0, completed: 1000 }, { source: "explore" }), 999_999)
  const own = describeStep(step({ created: 0, completed: 1000 }, {}), 999_999)
  expect(subagent.source).toBe("explore")
  expect(own.source).toBeUndefined()
})

test("tokens per second is undefined without model time", () => {
  expect(tokensPerSecond(100, undefined)).toBeUndefined()
  expect(tokensPerSecond(100, 0)).toBeUndefined()
})

test("the overview sums finished rounds and counts the running round only in rounds, running and time", () => {
  const first = step(
    { created: 0, completed: 65_000 },
    { tokens: tokens({ input: 1000, output: 1000, reasoning: 655, read: 300, write: 200 }) },
  )

  const second = step({ created: 0, completed: 30_000 }, { tokens: tokens({ output: 300 }) })
  const live = step({ created: 0 }, { running: true, activity: activity({ runningTools: ["bash"] }) })
  const overview = summarize([first, second, live], 20_000)

  expect(overview.rounds).toBe(3)
  expect(overview.running).toBe(1)
  expect(overview.input).toBe(1000)
  expect(overview.generated).toBe(1955)
  expect(overview.cacheRead).toBe(300)
  expect(overview.cacheWrite).toBe(200)
  expect(overview.totalInput).toBe(1500)
  expect(overview.hitRate).toBeCloseTo(0.2)
  expect(overview.tokensPerSecond).toBeCloseTo(1955 / 95, 2)
  expect(overview.totalMs).toBe(115_000)
  expect(overview.modelMs).toBe(115_000)
  expect(overview.toolMs).toBe(0)
  expect(overview.avgMs).toBeCloseTo(115_000 / 3)
})

test("the overview rate is total tokens over total model time, not a mean of round rates", () => {
  const fast = step({ created: 0, completed: 1000 }, { tokens: tokens({ output: 100 }) })
  const slow = step({ created: 0, completed: 10_000 }, { tokens: tokens({ output: 100 }) })
  const overview = summarize([fast, slow], 20_000)
  expect(overview.tokensPerSecond).toBeCloseTo(200 / 11)
})

test("a failed round with tokens counts in the totals", () => {
  const failed = step({ created: 0, completed: 1000 }, { tokens: tokens({ input: 5, output: 20, reasoning: 5 }) })
  const overview = summarize([failed], 3000)
  expect(overview.generated).toBe(25)
  expect(overview.tokensPerSecond).toBeCloseTo(25)
})

test("the overview has no rate, hit rate or average without rounds", () => {
  const overview = summarize([], 3000)
  expect(overview.rounds).toBe(0)
  expect(overview.tokensPerSecond).toBeUndefined()
  expect(overview.hitRate).toBeUndefined()
  expect(overview.avgMs).toBeUndefined()
})

test.each([
  [0, "0s"],
  [28_000, "28s"],
  [60_000, "1min"],
  [73_000, "1min13s"],
  [120_000, "2min"],
  [1_197_000, "19min57s"],
  [3_600_000, "1h0min"],
  [3_723_000, "1h2min3s"],
])("formats %d ms as %s", (ms, text) => {
  expect(formatDuration(ms)).toBe(text)
})

test("the rate counts from the first token, not from creation", () => {
  const done = step({ created: 0, firstToken: 4000, streamed: 14_000, completed: 14_000 }, { tokens: tokens({ output: 600 }) })
  const row = describeStep(done, 20_000)

  expect(row.modelMs).toBe(14_000)
  expect(row.tokensPerSecond).toBeCloseTo(60)
})
