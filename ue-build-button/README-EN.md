# UE Build Button (ue-build-button)

[中文](README.md)

Adds a "build the UE project" button to the OpenCode desktop session title row: a circled-U icon on the right opens a Chinese dropdown with "Build" and "Build & Open". It shows only when the current session directory root contains a `.uproject` (any UE project). Clicking build opens a "Build Output" side panel that streams the raw build log, shows error/warning counts and status, can switch to a problems list (file:line, code, message, click to locate), and ends with a success/failure toast.

## Install

The plugin lives in the OpenCode global config directory under `packages/ue-build-button/`, referenced once by the global `opencode.json` `plugins`:

```jsonc
{
  "plugins": [
    { "package": "./packages/ue-build-button", "options": { "rev": 2 } }
  ]
}
```

Do not place it in the global `plugins/` auto-discovery directory: auto-discovery loads only the server part and would duplicate the plugin ID against the config entry.

## Usage

- Build: compile only.
- Build & Open: launch the editor after a successful compile (skipped if already running).
- Only one build task at a time.
- The build script is bundled with the plugin (`scripts/build-ue.ps1`); nothing is written into the user's project. Projects shipping `Scripts/UeCore/Build-Editor.ps1` reuse it; others resolve the engine via "project engine association → registry → engine build entry".

## Layout

- `src/gui.tsx`: window UI (title-row button, dropdown, output panel) + main process (project detection, build, output buffer).
- `src/index.ts`: empty server part (so the plugin registers).
- `scripts/build-ue.ps1`: bundled build script.
- `src/icons/ue.svg`: monochrome UE circle mark (follows theme color).

## Notes

- The desktop GUI plugin API is experimental and may change between releases.
- Development pitfalls: see [DEVLOG.md](DEVLOG.md).