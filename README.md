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

## 注意

- 电脑端界面插件接口是实验性的，版本升级可能变动。
- `node_modules/` 不在仓库里，构建前先在插件目录里安装依赖。
