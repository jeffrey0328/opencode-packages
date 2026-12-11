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

## Install into OpenCode

### One-step install (recommended)

After cloning, run the install script from the repository root (needs `bun` or `npm`):

```powershell
git clone https://github.com/jeffrey0328/opencode-packages.git
cd opencode-packages
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

The script installs dependencies and builds each plugin, then adds the plugin paths to `plugins` in the global `opencode.json` (entries already there are skipped, and the file is backed up to `opencode.json.bak` first). Restart the OpenCode desktop app afterwards.

- Install one plugin only: add `-Plugin stats` or `-Plugin ue-build-button`.
- Config file in a non-default place: add `-Config <path>`.
- Already built, only want the config change: add `-SkipBuild`.
- If `opencode.json` contains comments, the script stops and says so; use the manual steps below.

### Manual install

1. Clone the repository, then install dependencies and build in the plugin directory you want:

   ```bash
   git clone https://github.com/jeffrey0328/opencode-packages.git
   cd opencode-packages/stats
   bun install
   bun run build
   ```

   Do the same for `ue-build-button`.

2. Open the global config `opencode.json` (on Windows, `%USERPROFILE%\.config\opencode\opencode.json`) and add the plugin directory's **absolute path** to `plugins`, with forward slashes:

   ```jsonc
   {
     "plugins": [
       "E:/path/to/opencode-packages/stats",
       { "package": "E:/path/to/opencode-packages/ue-build-button", "options": { "rev": 2 } }
     ]
   }
   ```

   Replace `E:/path/to` with where you cloned the repository. If you only want one plugin, list only that one.

3. Restart the OpenCode desktop app. `stats` appears in the side panel's + menu ("Session stats") and as the "Conversation stats" titlebar pill. `ue-build-button` shows its button in the title row when the session directory has a `.uproject`.

After a source change, rebuild and the app loads the new output.

## Notes

- The desktop GUI plugin interface is experimental and may change between versions.
- `node_modules/` is not in the repository. Install dependencies in the plugin directory before building.
