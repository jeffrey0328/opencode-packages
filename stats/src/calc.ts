export type Tokens = {
  input: number
  output: number
  reasoning: number
  cache: { read: number; write: number }
}

// What a round's message holds, as plain data: its last content part, the tools executing now, and a scheduled retry.
export type Activity = {
  last?: { kind: "text" } | { kind: "reasoning"; done: boolean } | { kind: "tool"; name: string; status: ToolStatus }
  runningTools: string[]
  retry?: number
}

type ToolStatus = "streaming" | "running" | "completed" | "error"

export type Phase =
  | { kind: "waiting" }
  | { kind: "reasoning" }
  | { kind: "writing" }
  | { kind: "toolInput"; name: string }
  | { kind: "tool"; name: string; more: number }
  | { kind: "retry"; attempt: number }
  | { kind: "finishing" }

export type Step = {
  model: string
  // The label of the subagent this round belongs to; undefined for the conversation itself.
  source?: string
  activity?: Activity
  // Set by the caller when the session decides liveness; otherwise a step without `completed` is running.
  running?: boolean
  time: { created: number; firstToken?: number; streamed?: number; completed?: number }
  tokens?: Tokens
}

export type StepRow = {
  model: string
  createdAt: number
  running: boolean
  source?: string
  phase?: Phase
  totalMs?: number
  modelMs?: number
  toolMs?: number
  input?: number
  generated?: number
  cacheRead?: number
  cacheWrite?: number
  hitRate?: number
  tokensPerSecond?: number
}

export type Overview = {
  rounds: number
  running: number
  subRounds: number
  input: number
  generated: number
  cacheRead: number
  cacheWrite: number
  totalInput: number
  hitRate?: number
  tokensPerSecond?: number
  totalMs: number
  modelMs: number
  toolMs: number
  avgMs?: number
}

export function isRunning(step: Step) {
  return step.running ?? step.time.completed === undefined
}

export function cacheHitRate(tokens: Tokens) {
  // `input` excludes cache, so the whole prompt is input + read + write.
  const prompt = tokens.input + tokens.cache.read + tokens.cache.write

  if (prompt === 0) return undefined

  return tokens.cache.read / prompt
}

export function generatedTokens(tokens: Pick<Tokens, "output" | "reasoning">) {
  return tokens.output + tokens.reasoning
}

// Tool settlement runs between `streamed` and `completed`, so the model time ends at `streamed`.
export function roundTimes(step: Step, now: number) {
  const end = isRunning(step) ? now : step.time.completed
  const totalMs = end === undefined ? undefined : end - step.time.created
  const modelEnd = step.time.streamed ?? end
  const modelMs = modelEnd === undefined ? undefined : modelEnd - step.time.created

  // The rate counts from the first streamed token, so the wait for it is not divided into the output rate.
  const rateMs = modelEnd === undefined ? undefined : modelEnd - (step.time.firstToken ?? step.time.created)

  if (step.time.streamed === undefined) return { totalMs, modelMs, rateMs, toolMs: 0 }

  return { totalMs, modelMs, rateMs, toolMs: end === undefined ? undefined : end - step.time.streamed }
}

export function tokensPerSecond(generated: number, ms: number | undefined) {
  if (ms === undefined || ms <= 0) return undefined

  return generated / (ms / 1000)
}

// What a running round is doing now, the highest-priority state first. A finished or stuck round has none.
export function phaseOf(step: Step): Phase | undefined {
  if (!isRunning(step)) return undefined

  const activity = step.activity
  const executing = activity?.runningTools ?? []

  if (activity?.retry !== undefined) return { kind: "retry", attempt: activity.retry }

  const tool = executing.at(-1)

  if (tool !== undefined) return { kind: "tool", name: tool, more: executing.length - 1 }

  if (step.time.streamed !== undefined) return { kind: "finishing" }

  const last = activity?.last

  if (last?.kind === "tool" && last.status === "streaming") return { kind: "toolInput", name: last.name }

  if (last?.kind === "reasoning" && !last.done) return { kind: "reasoning" }

  if (last === undefined && step.time.firstToken === undefined) return { kind: "waiting" }

  return { kind: "writing" }
}

// The server reports a round's tokens only when the round ends, so a running round has none.
export function describeStep(step: Step, now: number): StepRow {
  const running = isRunning(step)
  const times = roundTimes(step, now)
  const base = {
    model: step.model,
    createdAt: step.time.created,
    running,
    source: step.source,
    phase: phaseOf(step),
    totalMs: times.totalMs,
    modelMs: times.modelMs,
    toolMs: times.toolMs,
  }

  const tokens = step.tokens

  if (running || !tokens) return base

  return {
    ...base,
    input: tokens.input,
    generated: generatedTokens(tokens),
    cacheRead: tokens.cache.read,
    cacheWrite: tokens.cache.write,
    hitRate: cacheHitRate(tokens),
    tokensPerSecond: tokensPerSecond(generatedTokens(tokens), times.rateMs),
  }
}

// Totals and the rate cover finished rounds with usage. A running round counts only in rounds, running and time.
export function summarize(steps: Step[], now: number): Overview {
  const finished = steps.filter(isFinished)
  const total = (pick: (tokens: Tokens) => number) => sum(finished.map((step) => pick(step.tokens)))

  const totals: Tokens = {
    input: total((tokens) => tokens.input),
    output: total((tokens) => tokens.output),
    reasoning: total((tokens) => tokens.reasoning),
    cache: { read: total((tokens) => tokens.cache.read), write: total((tokens) => tokens.cache.write) },
  }

  const timed = finished.flatMap((step) => {
    const ms = roundTimes(step, now).rateMs

    if (ms === undefined || ms <= 0) return []

    return [{ generated: generatedTokens(step.tokens), ms }]
  })

  const times = steps.map((step) => roundTimes(step, now))
  const totalMs = sumDefined(times.map((time) => time.totalMs))

  return {
    rounds: steps.length,
    running: steps.filter(isRunning).length,
    subRounds: steps.filter((step) => step.source !== undefined).length,
    input: totals.input,
    generated: totals.output + totals.reasoning,
    cacheRead: totals.cache.read,
    cacheWrite: totals.cache.write,
    totalInput: totals.input + totals.cache.read + totals.cache.write,
    hitRate: cacheHitRate(totals),
    tokensPerSecond:
      timed.length === 0
        ? undefined
        : tokensPerSecond(sum(timed.map((item) => item.generated)), sum(timed.map((item) => item.ms))),
    totalMs,
    modelMs: sumDefined(times.map((time) => time.modelMs)),
    toolMs: sumDefined(times.map((time) => time.toolMs)),
    avgMs: steps.length === 0 ? undefined : totalMs / steps.length,
  }
}

// Whole seconds, with every unit below the largest non-zero one; a zero seconds part after minutes is dropped.
export function formatDuration(ms: number) {
  const seconds = Math.round(Math.max(0, ms) / 1000)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60

  if (hours > 0) return rest === 0 ? `${hours}h${minutes}min` : `${hours}h${minutes}min${rest}s`

  if (minutes > 0) return rest === 0 ? `${minutes}min` : `${minutes}min${rest}s`

  return `${rest}s`
}

export function isFinished(step: Step): step is Step & { tokens: Tokens } {
  return step.tokens !== undefined && !isRunning(step)
}

function sumDefined(values: readonly (number | undefined)[]) {
  return sum(values.flatMap((value) => (value === undefined ? [] : [value])))
}

function sum(values: number[]) {
  return values.reduce((total, value) => total + value, 0)
}
