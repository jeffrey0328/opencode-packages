# opencode-packages

[English](README-EN.md)

这个仓库收集我给 OpenCode 电脑端写的界面插件。

**这些插件需要基于改过的 OpenCode 才能用，在官方版本上无法运行。** 改过的版本见 [jeffrey0328/opencode-custom](https://github.com/jeffrey0328/opencode-custom)，它是基于 [OpenCode](https://github.com/anomalyco/opencode) 的定制检出。请先按那个仓库的说明安装或打包，再装这里的插件。

本项目不是 OpenCode 团队开发的，与官方没有任何隶属关系。

## 插件

| 目录 | 作用 |
| --- | --- |
| [`stats`](stats) | 会话统计：侧边栏统计面板（每轮耗时、速率、token、缓存命中率，含子代理），以及覆盖所有对话的「对话统计」整页。 |
| [`ue-build-button`](ue-build-button) | UE 编译按钮：在会话标题行加一个按钮，一键编译（或编译并打开）UE 工程，侧边栏实时显示编译输出和问题列表。 |

每个插件目录里有自己的 README，写了功能、安装和构建方法。

## 使用方法

1. 安装 [opencode-custom](https://github.com/jeffrey0328/opencode-custom) 的电脑端。
2. 进入要用的插件目录，运行 `bun run build`（或 `npm run build`），生成 `dist/gui-experimental.cjs`。
3. 在全局 `opencode.jsonc` 的 `plugins` 里加上这个插件目录的绝对路径，具体写法见各插件的 README。
4. 改动源码后重新构建，电脑端会从新的构建结果重新加载。

## 安装到 OpenCode

### 一键安装（推荐）

克隆仓库后，在仓库根目录运行安装脚本（需要 `bun` 或 `npm`）：

```powershell
git clone https://github.com/jeffrey0328/opencode-packages.git
cd opencode-packages
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

脚本会给每个插件装依赖并构建，再把插件路径写进全局 `opencode.json` 的 `plugins`（已有的会跳过，改之前会备份成 `opencode.json.bak`）。最后重启 OpenCode 电脑端即可。

- 只装某个插件：加 `-Plugin stats` 或 `-Plugin ue-build-button`。
- 配置文件不在默认位置：加 `-Config <路径>`。
- 已经构建过、只想改配置：加 `-SkipBuild`。
- 如果 `opencode.json` 里有注释，脚本会停下并提示，这时请按下面的手动步骤改。

### 手动安装

1. 克隆仓库，并在要用的插件目录里装依赖、构建：

   ```bash
   git clone https://github.com/jeffrey0328/opencode-packages.git
   cd opencode-packages/stats
   bun install
   bun run build
   ```

   `ue-build-button` 同理。

2. 打开全局配置文件 `opencode.json`（Windows 上是 `%USERPROFILE%\.config\opencode\opencode.json`），在 `plugins` 里加入插件目录的**绝对路径**，路径用正斜杠：

   ```jsonc
   {
     "plugins": [
       "E:/path/to/opencode-packages/stats",
       { "package": "E:/path/to/opencode-packages/ue-build-button", "options": { "rev": 2 } }
     ]
   }
   ```

   把 `E:/path/to` 换成你克隆仓库的位置。只装一个插件就只写那一项。

3. 重启 OpenCode 电脑端。`stats` 的入口在侧边栏 + 菜单的「会话统计」和标题栏的「对话统计」；`ue-build-button` 的按钮在会话目录里有 `.uproject` 时出现在标题行。

之后改了源码，只要重新构建，电脑端就会加载新的结果。

## 注意

- 电脑端界面插件接口是实验性的，版本升级可能变动。
- `node_modules/` 不在仓库里，构建前先在插件目录里安装依赖。
