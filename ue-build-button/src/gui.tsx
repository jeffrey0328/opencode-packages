import { spawn } from "node:child_process"
import { readdirSync, writeFileSync, appendFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Schema } from "effect"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { Ipc, Panel, Plugin, Slot, TitlebarItem, createKeyed } from "@opencode/plugin/gui"
import ue from "./icons/ue.svg?raw"
import buildScript from "../scripts/build-ue.ps1?raw"

const Ue = Ipc.define({
  id: "ue-build-button.api",
  methods: {
    isUeProject: { input: Schema.String, output: Schema.Boolean },
    build: {
      input: Schema.Struct({ directory: Schema.String, open: Schema.Boolean }),
      output: Schema.Struct({ ok: Schema.Boolean, code: Schema.Number, tail: Schema.String }),
    },
    output: {
      input: Schema.Struct({}),
      output: Schema.Struct({ running: Schema.Boolean, text: Schema.String }),
    },
  },
})

const copy = {
  title: "编译",
  build: "编译",
  buildOpen: "编译并打开",
  running: "编译中…",
  ok: "编译成功",
  okOpen: "编译成功，编辑器已启动",
  fail: "编译失败",
  busy: "已有编译任务在进行",
  logTitle: "编译输出",
  errors: "错误",
  warnings: "警告",
  raw: "原始日志",
  list: "问题列表",
  noIssues: "无错误 / 警告",
  pick: "选择编译方式",
}

interface Diag {
  severity: "error" | "warning"
  file: string
  line: number
  code: string
  message: string
}

function parseDiags(text: string): Diag[] {
  const out: Diag[] = []
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/^(.*?)[(:](\d+)(?:,\d+)?\)?:\s*(error|warning|fatal error)\s+([A-Za-z]+\d+):\s*(.*)$/)
    if (!m) continue
    out.push({
      severity: m[3] === "warning" ? "warning" : "error",
      file: m[1].trim(),
      line: Number(m[2]),
      code: m[4],
      message: m[5].trim(),
    })
  }
  return out
}

let busy = false
let out = ""

export default Plugin.define({
  icons: { ue },
  i18n: { en: copy, zh: copy, "zh-CN": copy },
  setup(ctx) {
    const [ueMap, setUeMap] = createStore<Record<string, boolean>>({})
    const [running, setRunning] = createSignal(false)
    // DOM reads (draft project picker) are not reactive; tick forces re-evaluation.
    const [probe, setProbe] = createSignal(0)
    const probeId = setInterval(() => setProbe((n) => n + 1), 1000)

    const ensureUe = (dir: string) => {
      if (ueMap[dir] !== undefined) return
      void ctx
        .main(Ue)
        .isUeProject(dir)
        .then((ok) => setUeMap(dir, ok))
        .catch(() => setUeMap(dir, false))
    }

    // Directory of the routed session, or of the project picked on the new-session (draft) page.
    const resolveDir = (): string | undefined => {
      const session = ctx.sessions.current()
      if (session) return session.directory
      if (!ctx.router.path().startsWith("/new-session")) return undefined
      // The selected project path is rendered as a bare text node; walk text nodes, not elements.
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      let n: Node | null
      while ((n = walker.nextNode())) {
        const t = (n.nodeValue || "").trim()
        if (!/^[A-Za-z]:[\\/]/.test(t) || t.length < 4) continue
        const el = n.parentElement
        if (!el) continue
        const rect = el.getBoundingClientRect()
        if (rect.left < 250 || rect.width === 0) continue // skip the left sidebar
        return t
      }
      return undefined
    }

    const LogView = () => {
      const [text, setText] = createSignal("")
      const [isRunning, setIsRunning] = createSignal(true)
      const [showRaw, setShowRaw] = createSignal(true)
      let logEl: HTMLDivElement | undefined
      const tick = async () => {
        try {
          const r = await ctx.main(Ue).output({})
          setText(r.text)
          setIsRunning(r.running)
          if (logEl) logEl.scrollTop = logEl.scrollHeight
        } catch (e) {
          setText("output() 调用失败: " + String(e))
        }
      }
      const id = setInterval(tick, 1000)
      void tick()
      onCleanup(() => clearInterval(id))

      const diags = () => parseDiags(text())
      const errors = () => diags().filter((d) => d.severity === "error")
      const warnings = () => diags().filter((d) => d.severity === "warning")

      const openDiag = (d: Diag) => {
        const screen = ctx.screen.current()
        const dir = ctx.sessions.current()?.directory ?? ""
        if (!screen) return
        const rel = d.file.startsWith(dir) ? d.file.slice(dir.length).replace(/^[\\/]+/, "") : d.file
        void screen.file.sync(rel)
        screen.file.selection.set(rel, { startLine: d.line, endLine: d.line })
      }

      const Row = (props: { d: Diag }) => (
        <div
          onClick={() => openDiag(props.d)}
          style="display:flex;gap:8px;align-items:flex-start;padding:6px 12px;cursor:pointer;border-bottom:1px solid rgba(128,128,128,0.15);"
        >
          <span
            style={
              "flex:none;margin-top:3px;width:8px;height:8px;border-radius:50%;background:" +
              (props.d.severity === "error" ? "#e5534b" : "#d29922")
            }
          />
          <div style="min-width:0;">
            <div style="font-size:12px;font-weight:600;">
              {props.d.file.split(/[\\/]/).pop()}:{props.d.line}
              <span style="opacity:0.6;font-weight:400;"> {props.d.code}</span>
            </div>
            <div style="font-size:12px;opacity:0.85;white-space:pre-wrap;">{props.d.message}</div>
          </div>
        </div>
      )

      return (
        <div style="display:flex;flex-direction:column;height:100%;min-height:320px;">
          <div style="flex:none;display:flex;gap:12px;align-items:center;padding:8px 12px;border-bottom:1px solid rgba(128,128,128,0.2);font-size:12px;">
            <span style="color:#e5534b;font-weight:600;">
              {ctx.t("errors")} {errors().length}
            </span>
            <span style="color:#d29922;font-weight:600;">
              {ctx.t("warnings")} {warnings().length}
            </span>
            <span style="opacity:0.7;">{isRunning() ? ctx.t("running") : errors().length ? ctx.t("fail") : ctx.t("ok")}</span>
            <span style="flex:1;" />
            <ctx.ui.Button size="small" variant="ghost" onClick={() => setShowRaw(!showRaw())}>
              {showRaw() ? ctx.t("list") : ctx.t("raw")}
            </ctx.ui.Button>
          </div>
          <div ref={logEl} style="flex:1;overflow:auto;">
            <Show when={!showRaw()} fallback={<pre style="margin:0;padding:12px;font-size:12px;line-height:1.5;white-space:pre-wrap;">{text()}</pre>}>
              <Show when={diags().length} fallback={<div style="padding:12px;font-size:12px;opacity:0.7;">{isRunning() ? ctx.t("running") : ctx.t("noIssues")}</div>}>
                <For each={diags()}>{(d) => <Row d={d} />}</For>
              </Show>
            </Show>
          </div>
        </div>
      )
    }

    const run = (open: boolean, dirOverride?: string) => {
      const session = ctx.sessions.current()
      const dir = dirOverride ?? session?.directory
      if (!dir || running()) return
      setRunning(true)
      if (session) ctx.layout.open(`${ctx.id}:log`, session)
      else ctx.dialogs.open(() => <LogView />)
      const toast = ctx.toast.show({ variant: "loading", title: ctx.t("running"), persistent: true })
      const done = (ok: boolean, tail: string) => {
        toast.dismiss()
        setRunning(false)
        if (ok) ctx.toast.show({ variant: "success", title: open ? ctx.t("okOpen") : ctx.t("ok") })
        else ctx.toast.show({ variant: "error", title: ctx.t("fail"), description: tail, duration: 15000 })
      }
      void ctx
        .main(Ue)
        .build({ directory: dir, open })
        .then((r) => done(r.ok, r.tail))
        .catch((e) => done(false, String(e)))
    }

    const HeaderButton = (props: { session: { directory: string } }) => {
      createKeyed(
        () => props.session.directory,
        (dir) => ensureUe(dir),
      )
      return (
        <Show when={ueMap[props.session.directory]}>
          <ctx.ui.Menu
            label={ctx.t("title")}
            trigger="icon"
            icon={ctx.icons.ue}
            placement="bottom-end"
            disabled={running()}
            items={[
              { label: ctx.t("build"), onSelect: () => run(false) },
              { label: ctx.t("buildOpen"), onSelect: () => run(true) },
            ]}
          />
        </Show>
      )
    }

    ctx.add(Slot, {
      at: "session.header",
      order: 10,
      render: (input) => <HeaderButton session={input.session} />,
    })

    // Draft / new-session page: top-right titlebar pill (directory resolution now works there).
    ctx.add(TitlebarItem, (): TitlebarItem | undefined => {
      probe()
      if (ctx.sessions.current()) return undefined // session pages use the header menu instead
      const dir = resolveDir()
      if (!dir) return undefined
      ensureUe(dir)
      if (!ueMap[dir]) return undefined
      return {
        id: "build",
        label: ctx.t("title"),
        icon: ctx.icons.ue,
        busy: running(),
        run: () => {
          void ctx.dialogs
            .select({
              title: ctx.t("pick"),
              options: [
                { title: ctx.t("build"), value: "build" },
                { title: ctx.t("buildOpen"), value: "open" },
              ],
            })
            .then((v) => {
              if (v) run(v === "open", dir)
            })
        },
      }
    })

    const logTab = {
      id: "log",
      get title() {
        return ctx.t("logTitle")
      },
      closable: "hover" as const,
      fallback: true,
    }
    ctx.add(Panel, {
      id: "log",
      region: "side",
      list: (input) => (input.open.includes("log") ? [logTab] : []),
      render: () => <LogView />,
    })

    return () => clearInterval(probeId)
  },
  main(ctx) {
    ctx.provide(Ue, {
      isUeProject: async (directory) => {
        try {
          return readdirSync(directory).some((n) => n.endsWith(".uproject") && !n.endsWith(".tmp"))
        } catch {
          return false
        }
      },
      output: async () => ({ running: busy, text: out }),
      build: async ({ directory, open }) => {
        if (busy) return { ok: false, code: -1, tail: copy.busy }
        busy = true
        out = ""
        try {
          const scriptPath = path.join(os.tmpdir(), "ue-build-button-build.ps1")
          writeFileSync(scriptPath, buildScript)
          const logPath = path.join(os.tmpdir(), "ue-build-button-last.log")
          writeFileSync(logPath, "")
          return await new Promise<{ ok: boolean; code: number; tail: string }>((resolve) => {
            const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, "-ProjectRoot", directory]
            if (open) args.push("-Open")
            const child = spawn("powershell.exe", args, { cwd: directory, windowsHide: true })
            child.stdout.on("data", (d) => {
              out += d
              appendFileSync(logPath, d)
            })
            child.stderr.on("data", (d) => {
              out += d
              appendFileSync(logPath, d)
            })
            child.on("error", (e) => {
              out += String(e)
              resolve({ ok: false, code: -1, tail: String(e) })
            })
            child.on("close", (code) =>
              resolve({
                ok: code === 0,
                code: code ?? -1,
                tail: out.trim().split(/\r?\n/).slice(-12).join("\n"),
              }),
            )
          })
        } finally {
          busy = false
        }
      },
    })
  },
})