import { isFinished, type Step } from "./calc"
import { describeTurn, groupTurns, summarizeTurns, type Marker, type TurnOverview, type TurnRow } from "./turn"

// One assistant message, with the session it came from. Subagent rounds carry `source`, like in the routed panel.
export type Round = Step & { sessionID: string }

// A root session with all its descendants. `updatedAt` is the family's last activity: the newest `time.updated` among
// the root and every descendant. `markers` are the prompts and idle markers of the root session, which bound its turns.
export type Conversation = { id: string; title?: string; updatedAt: number; rounds: Round[]; markers: Marker[] }

export type ConversationRow = {
  id: string
  shortID: string
  lastActive: number
  model?: string
  rounds: number
  subRounds: number
  tokensPerSecond?: number
  totalMs: number
  modelMs: number
  toolMs: number
  input?: number
  generated?: number
  cacheRead?: number
  cacheWrite?: number
  hitRate?: number
}

export type RoundRow = TurnRow & { conversationID: string; shortID: string }

export type AllOverview = TurnOverview & { conversations: number }

export function conversationRow(conversation: Conversation, now: number): ConversationRow {
  const summary = summarizeTurns(turnsOf(conversation), now)
  // Token totals come from finished rounds only; with none, they are unknown, not zero, as in a round's own cells.
  const measured = conversation.rounds.some(isFinished)

  return {
    id: conversation.id,
    shortID: shortIDOf(conversation.id),
    lastActive: conversation.updatedAt,
    model: modelLabel(conversation.rounds),
    rounds: summary.rounds,
    subRounds: summary.subRounds,
    tokensPerSecond: summary.tokensPerSecond,
    totalMs: summary.totalMs,
    modelMs: summary.modelMs,
    toolMs: summary.toolMs,
    input: measured ? summary.input : undefined,
    generated: measured ? summary.generated : undefined,
    cacheRead: measured ? summary.cacheRead : undefined,
    cacheWrite: measured ? summary.cacheWrite : undefined,
    hitRate: summary.hitRate,
  }
}

export function roundRows(conversations: readonly Conversation[], now: number): RoundRow[] {
  return conversations
    .flatMap((conversation) => {
      const shortID = shortIDOf(conversation.id)

      return turnsOf(conversation).map((turn) => ({
        ...describeTurn(turn, now),
        conversationID: conversation.id,
        shortID,
      }))
    })
    .toSorted((a, b) => b.createdAt - a.createdAt)
}

export function overviewOf(conversations: readonly Conversation[], now: number): AllOverview {
  return { ...summarizeTurns(conversations.flatMap(turnsOf), now), conversations: conversations.length }
}

export function orderConversations(conversations: readonly Conversation[]) {
  return conversations.toSorted((a, b) => b.updatedAt - a.updatedAt)
}

function turnsOf(conversation: Conversation) {
  return groupTurns(conversation.rounds, conversation.markers)
}

function shortIDOf(id: string) {
  return id.slice(-8)
}

// The most used model; a tie goes to the model used first. ` +N` counts the other distinct models.
function modelLabel(rounds: readonly Step[]) {
  const counts = new Map<string, number>()

  rounds.forEach((round) => counts.set(round.model, (counts.get(round.model) ?? 0) + 1))

  const ranked = [...counts].toSorted(([, a], [, b]) => b - a)
  const top = ranked.at(0)

  if (top === undefined) return undefined

  const others = ranked.length - 1

  return others === 0 ? top[0] : `${top[0]} +${others}`
}
