# UE 编译按钮（ue-build-button）

[English](README-EN.md)

给 OpenCode 电脑端加一个「编译 UE 工程」的标题行按钮：会话标题行右侧显示一个圆形 U 图标，点开是中文下拉菜单「编译」「编译并打开」；仅当当前会话目录根下存在 `.uproject` 时显示（任何 UE 工程）。点编译后自动打开侧边栏「编译输出」，实时滚动编译原文，顶部显示错误/警告计数与状态，可切换「问题列表」（文件:行号、错误码、消息、点击定位），结束弹成功/失败提示。

## 安装

插件放在 OpenCode 全局配置目录的 `packages/ue-build-button/`，由全局 `opencode.json` 的 `plugins` 唯一引用：

```jsonc
{
  "plugins": [
    { "package": "./packages/ue-build-button", "options": { "rev": 2 } }
  ]
}
```

不要把它放进全局 `plugins/` 自动扫描目录：自动扫描只加载服务端部分，且会与配置条目产生重复 ID。

## 使用

- 编译：只编译。
- 编译并打开：编译成功后启动编辑器（编辑器已在跑则跳过）。
- 同一时间只允许一个编译任务。
- 编译脚本内置于插件（`scripts/build-ue.ps1`），不往用户项目里放脚本：自带 `Scripts/UeCore/Build-Editor.ps1` 的工程复用之；其余按「工程引擎关联 → 注册表 → 引擎编译入口」查找引擎后编译。

## 结构

- `src/gui.tsx`：界面（标题行按钮、下拉、编译输出面板）＋主进程（工程检测、编译、输出缓冲）。
- `src/index.ts`：服务端空壳（让插件被注册）。
- `scripts/build-ue.ps1`：内置编译脚本。
- `src/icons/ue.svg`：单色 UE 圆形标志（随主题变色）。

## 注意

- 电脑端界面插件接口为实验性，版本升级可能变动。
- 开发期踩坑见 [DEVLOG.md](DEVLOG.md)。