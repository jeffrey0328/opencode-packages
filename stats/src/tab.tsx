import { createMemo, createSignal, Index, mapArray, onCleanup, Show } from "solid-js"
import type { SessionMessageAssistant } from "@opencode/client/promise"
import { createKeyed, usePlugin, type MountedSession } from "@opencode/plugin/gui"
import { Card } from "./card"
import { isRunning, type Activity, type Phase, type Step } from "./calc"
import { createStatsFormatter } from "./format"
import { descendantsOf } from "./tree"
import { describeTurn, groupTurns, summarizeTurns, type Marker, type TurnRow } from "./turn"

export default function SessionStatsTab(props: { session: MountedSession }) {
  const ctx = usePlugin()
  const formatter = createMemo(() => createStatsFormatter(ctx.locale.locale()))
  const [now, setNow] = createSignal(Date.now())

  // The routed session and its descendants: its subagents, and their subagents.
  const ids = createMemo(() => {
    const id = props.session.id

    if (!id) return []

    const data = props.session.server.data

    return [id, ...descendantsOf(id, data.session.family(id), (sessionID) => data.session.get(sessionID)?.parentID)]
  })

  // Loads each session's children and messages whenever the tree grows. Live events update the store only for
  // sessions whose messages are loaded, so every descendant's messages are read here.
  createKeyed(
    () => ids().join(",") || undefined,
    (key) => {
      const data = props.session.server.data

      key.split(",").forEach((id) => {
        void data.session.sync(id, { children: true }).catch((cause: unknown) => console.error("[stats] sync", cause))
        void data.session.message.sync(id).catch((cause: unknown) => console.error("[stats] sync", cause))
      })
    },
  )

  // One memo per session and per message, so a round's work reruns only when that round changes. Only the routed
  // session's prompts and idle markers bound turns.
  const perSession = mapArray(ids, (id) => {
    const messages = createMemo(() => props.session.server.data.session.message.list(id))

    return mapArray(messages, (message) =>
      createMemo((): { step: Step } | { marker: Marker } | undefined => {
        if (id === props.session.id && (message.type === "user" || message.type === "synthetic"))
          return { marker: { kind: "input", created: message.time.created } }

        if (id === props.session.id && message.type === "idle")
          return { marker: { kind: "idle", created: message.time.created } }

        if (message.type !== "assistant") return undefined

        const data = props.session.server.data
        const info = data.session.get(id)
        const source = id === props.session.id ? undefined : (info?.agent ?? info?.title ?? "subagent")
        const running = data.session.status(id) === "running" && message.time.completed === undefined

        return { step: { ...stepOf(message), source, running } }
      }),
    )
  })

  const entries = createMemo(() =>
    perSession().flatMap((session) => session().flatMap((entry) => entry() ?? [])),
  )

  const steps = createMemo(() => entries().flatMap((entry) => ("step" in entry ? [entry.step] : [])))

  const turns = createMemo(() =>
    groupTurns(
      steps(),
      entries().flatMap((entry) => ("marker" in entry ? [entry.marker] : [])),
    ),
  )

  const running = createMemo(() => steps().some(isRunning))

  // A running compaction is always among the newest messages, so only the last 20 of each session are read.
  const compacting = createMemo(() =>
    ids().some((id) =>
      props.session.server.data.session.message
        .list(id)
        .slice(-20)
        .some((message) => message.type === "compaction" && message.status === "running"),
    ),
  )

  // Ticks the live figures while a round runs. The interval syncs with the wall clock, which Solid does not own.
  createKeyed(running, () => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 500)
    onCleanup(() => clearInterval(timer))
  })

  const ordered = createMemo(() =>
    turns()
      .map((turn) => describeTurn(turn, turn.steps.some(isRunning) ? now() : 0))
      .toReversed(),
  )

  const overview = createMemo(() => summarizeTurns(turns(), now()))

  // The latest round's completed (or created) time, or the live clock while a round runs.
  const clockAt = createMemo(() => {
    if (running()) return now()

    const latest = steps().at(-1)

    return latest?.time.completed ?? latest?.time.created
  })

  const roundsSummary = () => {
    const summary = overview()

    if (summary.running > 0) return ctx.plural("cards.rounds.running", summary.rounds, { running: summary.running })

    return ctx.plural("cards.rounds", summary.rounds)
  }

  const roundsWithSubagents = () => {
    const summary = overview()

    if (summary.subRounds === 0) return roundsSummary()

    return `${roundsSummary()} · ${ctx.plural("cards.subagents", summary.subRounds)}`
  }

  // A tool or a retry is amber; the model's own states are blue.
  const isAmber = (phase: Phase) => phase.kind === "tool" || phase.kind === "retry"

  const phaseText = (phase: Phase) => {
    if (phase.kind === "tool")
      return phase.more > 0
        ? ctx.t("phase.toolMore", { name: phase.name, more: phase.more })
        : ctx.t("phase.tool", { name: phase.name })

    if (phase.kind === "toolInput") return ctx.t("phase.toolInput", { name: phase.name })

    if (phase.kind === "retry") return ctx.t("phase.retry", { attempt: phase.attempt })

    if (phase.kind === "reasoning") return ctx.t("phase.reasoning")

    if (phase.kind === "writing") return ctx.t("phase.writing")

    if (phase.kind === "finishing") return ctx.t("phase.finishing")

    return ctx.t("phase.waiting")
  }

  const RoundCard = (cardProps: { row: TurnRow }) => (
    <div classList={{ "oc-stats-round": true, "oc-stats-round-live": cardProps.row.running }}>
      <div class="oc-stats-round-head">
        <div class="oc-stats-round-id">
          <Show when={cardProps.row.subagents > 0}>
            <span class="oc-stats-source">{ctx.plural("turn.subagents", cardProps.row.subagents)}</span>
          </Show>
          <Show when={cardProps.row.phase}>
            {(phase) => (
              <span classList={{ "oc-stats-tool": isAmber(phase()), "oc-stats-phase": !isAmber(phase()) }}>
                {phaseText(phase())}
              </span>
            )}
          </Show>
          <span class="oc-stats-mono oc-stats-muted oc-stats-truncate">
            {formatter().clock(cardProps.row.createdAt)} · {cardProps.row.model}
          </span>
        </div>
        <span class="oc-stats-round-rate">
          {ctx.t("cards.rate.value", { rate: formatter().rate2(cardProps.row.tokensPerSecond) })}
        </span>
      </div>
      <div class="oc-stats-round-grid">
        <div class="oc-stats-pair">
          <span class="oc-stats-pair-label">{ctx.t("round.total")}</span>
          <span class="oc-stats-mono oc-stats-pair-value">{formatter().duration(cardProps.row.totalMs)}</span>
        </div>
        <div class="oc-stats-pair">
          <span class="oc-stats-pair-label">{ctx.t("round.modelTools")}</span>
          <span class="oc-stats-mono oc-stats-pair-value">
            {formatter().duration(cardProps.row.modelMs)} / {formatter().duration(cardProps.row.toolMs)}
          </span>
        </div>
        <div class="oc-stats-pair">
          <span class="oc-stats-pair-label">{ctx.t("round.inOut")}</span>
          <span class="oc-stats-mono oc-stats-pair-value">
            {formatter().count(cardProps.row.input)} / {formatter().count(cardProps.row.generated)}
          </span>
        </div>
        <div class="oc-stats-pair">
          <span class="oc-stats-pair-label">{ctx.t("round.cache")}</span>
          <span class="oc-stats-mono oc-stats-pair-value">
            {formatter().count(cardProps.row.cacheRead)} ({formatter().percent(cardProps.row.hitRate)})
          </span>
        </div>
      </div>
    </div>
  )

  return (
    <div class="oc-stats-root" data-scrollable>
      <div data-slot="stats-content" class="oc-stats-content">
        <div class="oc-stats-titlebar">
          <span class="oc-stats-title">{ctx.t("tab.title")}</span>
          <span classList={{ "oc-stats-dot": true, "oc-stats-dot-live": running() }} />
          <Show when={compacting()}>
            <span class="oc-stats-phase">{ctx.t("phase.compacting")}</span>
          </Show>
        </div>

        <div class="oc-stats-cards">
          <Card
            label={ctx.t("cards.rate.label")}
            value={ctx.t("cards.rate.value", { rate: formatter().rate1(overview().tokensPerSecond) })}
            sub={roundsWithSubagents()}
            tone="accent"
          />
          <Card
            label={ctx.t("cards.time.label")}
            value={formatter().duration(overview().totalMs)}
            sub={ctx.t("cards.time.sub", {
              avg: formatter().duration(overview().avgMs),
              model: formatter().duration(overview().modelMs),
              tool: formatter().duration(overview().toolMs),
            })}
          />
          <Card
            label={ctx.t("cards.tokens.label")}
            value={ctx.t("cards.tokens.value", {
              input: formatter().count(overview().input),
              output: formatter().count(overview().generated),
            })}
            sub={ctx.t("cards.tokens.sub", { total: formatter().count(overview().totalInput) })}
          />
          <Card
            label={ctx.t("cards.hit.label")}
            value={formatter().percent(overview().hitRate)}
            sub={ctx.t("cards.hit.sub", { cacheRead: formatter().count(overview().cacheRead) })}
            tone="success"
          />
        </div>

        <div class="oc-stats-section">
          <div class="oc-stats-section-head">
            <span class="oc-stats-muted">{ctx.t("rounds.title")}</span>
            <span class="oc-stats-mono oc-stats-muted">{formatter().clock(clockAt())}</span>
          </div>
          <Show when={ordered().length > 0} fallback={<div class="oc-stats-muted">{ctx.t("rounds.empty")}</div>}>
            <Index each={ordered()}>{(row) => <RoundCard row={row()} />}</Index>
          </Show>
        </div>
      </div>
    </div>
  )
}

function stepOf(message: SessionMessageAssistant): Step {
  return {
    model: message.model.id,
    activity: activityOf(message),
    time: message.time,
    tokens: message.tokens,
  }
}

function activityOf(message: SessionMessageAssistant): Activity {
  const runningTools = message.content.flatMap((part) =>
    part.type === "tool" && part.state.status === "running" ? [part.name] : [],
  )

  return { last: lastPart(message), runningTools, retry: message.retry?.attempt }
}

function lastPart(message: SessionMessageAssistant): Activity["last"] {
  const part = message.content.at(-1)

  if (!part) return undefined

  if (part.type === "text") return { kind: "text" }

  if (part.type === "reasoning") return { kind: "reasoning", done: part.time?.completed !== undefined }

  return { kind: "tool", name: part.name, status: part.state.status }
}
