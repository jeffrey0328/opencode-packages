# opencode-stats-plugin

A session stats panel for OpenCode Desktop. For the routed session it shows:

- four summary cards: the average rate per round and the round count, the total and average time with the model and tool split, the input and output tokens, and the cache hit rate;
- a header with a clock: the live time while a round runs, otherwise the time of the latest round;
- one card per assistant message (a round), newest first: the time and model, the tool being executed (when one is running), the rate in tokens per second, the total time, the model and tool time, the input and output tokens, and the cache read and hit rate.

A round's tokens and tokens per second appear when the round ends: the server reports token usage only at that point. While a round runs, its time, model and tool split, and executing tool update live, and its token figures show "—".

A running round shows what the model is doing in a pill: waiting for the model, reasoning, writing, preparing a tool call, running a tool (amber, with a count when several run), retrying (amber), or finishing. A context compaction shows as a pill in the title bar. The states are read from the live message, in that priority.

The panel also counts the subagents of the conversation: its child sessions and their children. Their rounds appear in the round list, marked with the subagent's name, and in the totals, which load when the panel opens. Because the totals add up each round's time, subagents that run in parallel can add up to more than the wall-clock time.

The panel is a side panel tab. Open it from the **+** menu of the side panel ("Session stats"), or with the "Open session stats" command in the command palette.

## Conversation stats page

A full page, "Conversation stats", covers every conversation the desktop app knows about. Open it from its titlebar pill.

- Four cards: conversations and rounds, total time with the average per round, input and output tokens, and the overall cache hit rate. They are computed from the same figures as the panel.
- Two views: **By conversation** (one row per conversation: last activity, ID, model, rounds, average rate, total time split into model and tools, input, output, cache and hit rate) and **All rounds** (one row per round, newest first, with the subagent tag). The all-rounds view shows 200 rounds at a time; **Show more** adds 200.
- It lists every conversation of the desktop app's server, across all projects, newest first. The first 50 load at once and the table fills as each one is read. **Show all conversations** then lists and reads the rest, page by page. Subagent sessions and archived conversations are left out.
- **Refresh** reloads the conversations on the page. Conversations that have not changed are reused from memory, so a refresh is quick.
- Conversations that fail to read are counted in one line; the rest still show.
- The page reads the desktop app's own server. It needs a desktop app version that supports plugin pages. On an older app the titlebar pill shows a notice instead of opening the page.

## Definitions

- Total time is from the round's creation to its completion, or to now while it runs.
- Model time is from the creation to the end of the model's output (the streamed time), or to completion when there is no streamed time. Tool time is the rest, from the streamed time to completion.
- Tokens per second is the generated tokens (output plus reasoning) divided by the time from the first streamed token to the end of the output (from creation when the first-token time is not recorded), so the wait for the first token is not counted. The overview divides the sum of tokens by the sum of model time over the finished rounds.
- Cache hit rate is the cache read divided by the whole input (input plus cache read and write).

## Build

```bash
bun run build
```

This writes `dist/gui-experimental.cjs`, the one file the desktop app loads. The build fails if the bundle imports anything the app does not provide to plugin GUIs.

```bash
bun test
```

The tests cover the statistics logic and check that the built bundle passes the host's own bundle evaluator. The evaluator test is skipped until `dist` exists.

## Enable

Add this directory to `plugins` in your global `opencode.jsonc`, with the absolute path and forward slashes:

```jsonc
{
  "plugins": ["<path to this repository>/packages/plugins/stats"],
}
```

Rebuild with `bun run build` (or `vite build --watch`) after each change. The desktop app reloads the panel from the new bundle.
