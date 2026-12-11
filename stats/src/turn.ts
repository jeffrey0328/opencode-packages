import { isFinished, isRunning, phaseOf, summarize, type Overview, type Step, type StepRow } from "./calc"

// A message of the conversation itself that bounds a turn: a prompt that starts one, or an idle marker that ends it.
export type Marker = { kind: "input" | "idle"; created: number }

// Everything between a prompt and the point where the conversation goes idle: all the rounds of the conversation and
// of the subagents it started.
export type Turn = { startedAt: number; steps: Step[] }

export type TurnRow = StepRow & { steps: number; subagents: number }

export type TurnOverview = Overview

type Event = { at: number; marker?: Marker; step?: Step }

type Draft = { startedAt: number; steps: Step[] }

// Groups rounds into turns the way the conversation view does: a turn starts at the first prompt after an idle marker
// and ends at the next idle marker. A conversation recorded without idle markers ends a turn at the next prompt.
// Rounds without a `source` belong to the conversation itself; the others are subagent rounds, and join the turn that
// was running when they started.
export function groupTurns(steps: readonly Step[], markers: readonly Marker[]): Turn[] {
  const legacy = !markers.some((marker) => marker.kind === "idle")
  const events: Event[] = [
    ...markers.map((marker) => ({ at: marker.created, marker })),
    ...steps.filter((step) => step.source === undefined).map((step) => ({ at: step.time.created, step })),
  ].toSorted((a, b) => a.at - b.at)

  const turns: Draft[] = []
  let open: Draft | undefined

  events.forEach((event) => {
    if (event.marker?.kind === "idle") {
      open = undefined
      return
    }

    if (event.marker) {
      if (legacy || open === undefined) {
        open = { startedAt: event.at, steps: [] }
        turns.push(open)
      }
      return
    }

    if (open === undefined) {
      open = { startedAt: event.at, steps: [] }
      turns.push(open)
    }

    if (event.step) open.steps.push(event.step)
  })

  const subagents = steps.filter((step) => step.source !== undefined).toSorted((a, b) => a.time.created - b.time.created)

  subagents.forEach((step) => {
    const owner = turns.findLast((turn) => turn.startedAt <= step.time.created) ?? turns.at(0)

    if (owner) owner.steps.push(step)
    else turns.push({ startedAt: step.time.created, steps: [step] })
  })

  return turns
    .filter((turn) => turn.steps.length > 0)
    .map((turn) => ({ startedAt: turn.startedAt, steps: turn.steps.toSorted((a, b) => a.time.created - b.time.created) }))
}

export function describeTurn(turn: Turn, now: number): TurnRow {
  const summary = summarize(turn.steps, now)
  const running = summary.running > 0
  const measured = turn.steps.some(isFinished)
  const latest = turn.steps.findLast(isRunning)
  const own = turn.steps.filter((step) => step.source === undefined)

  return {
    model: (own.at(-1) ?? turn.steps.at(-1))?.model ?? "",
    createdAt: turn.startedAt,
    running,
    phase: latest ? phaseOf(latest) : undefined,
    totalMs: turnMs(turn, now),
    modelMs: summary.modelMs,
    toolMs: summary.toolMs,
    input: measured ? summary.input : undefined,
    generated: measured ? summary.generated : undefined,
    cacheRead: measured ? summary.cacheRead : undefined,
    cacheWrite: measured ? summary.cacheWrite : undefined,
    hitRate: summary.hitRate,
    tokensPerSecond: summary.tokensPerSecond,
    steps: turn.steps.length,
    subagents: summary.subRounds,
  }
}

// Token totals and the rate add up the rounds, so they are the same as without grouping. The counts and the time are
// per turn: a turn's time runs from its prompt to its last completion, or to now while it runs.
export function summarizeTurns(turns: readonly Turn[], now: number): TurnOverview {
  const summary = summarize(
    turns.flatMap((turn) => turn.steps),
    now,
  )
  const totalMs = turns.reduce((total, turn) => total + (turnMs(turn, now) ?? 0), 0)

  return {
    ...summary,
    rounds: turns.length,
    running: turns.filter((turn) => turn.steps.some(isRunning)).length,
    totalMs,
    avgMs: turns.length === 0 ? undefined : totalMs / turns.length,
  }
}

function turnMs(turn: Turn, now: number) {
  if (turn.steps.some(isRunning)) return now - turn.startedAt

  const ends = turn.steps.flatMap((step) => (step.time.completed === undefined ? [] : [step.time.completed]))

  if (ends.length === 0) return undefined

  return Math.max(...ends) - turn.startedAt
}
