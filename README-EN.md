# opencode-packages

[中文](README.md)

A collection of GUI plugins I wrote for the OpenCode desktop app.

**These plugins need the modified OpenCode to work. They do not run on the official build.** The modified build is [jeffrey0328/opencode-custom](https://github.com/jeffrey0328/opencode-custom), a customized checkout of [OpenCode](https://github.com/anomalyco/opencode). Install or package that first, following its README, then install the plugins here.

This project is not made by the OpenCode team and has no affiliation with it.

## Plugins

| Directory | What it does |
| --- | --- |
| [`stats`](stats) | Session stats: a side panel with per-round time, rate, tokens and cache hit rate (subagents included), and a full "Conversation stats" page covering every conversation. |
| [`ue-build-button`](ue-build-button) | UE build button: adds a button to the session title row that builds (or builds and opens) a UE project, with live build output and a problem list in the side panel. |

Each plugin directory has its own README with its features, install steps and build steps.

## Usage

1. Install the desktop app from [opencode-custom](https://github.com/jeffrey0328/opencode-custom).
2. In the plugin directory you want, run `bun run build` (or `npm run build`) to produce `dist/gui-experimental.cjs`.
3. Add the plugin directory's absolute path to `plugins` in your global `opencode.jsonc`. See each plugin's README for the exact form.
4. Rebuild after each source change; the desktop app reloads from the new build.

## Notes

- The desktop GUI plugin interface is experimental and may change between versions.
- `node_modules/` is not in the repository. Install dependencies in the plugin directory before building.
