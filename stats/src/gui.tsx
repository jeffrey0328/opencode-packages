import { Command, MenuItem, Page, Panel, Plugin, Style, TitlebarItem, type PanelTab } from "@opencode/plugin/gui"
import { i18n } from "./i18n"
import StatsPage from "./page"
import SessionStatsTab from "./tab"
import css from "./stats.css?inline"

export default Plugin.define({
  i18n,
  setup(ctx) {
    ctx.add(Style, css)

    const open = () => {
      const session = ctx.sessions.current()

      if (session) ctx.layout.open(`${ctx.id}:main`, session)
    }

    const tab: PanelTab = {
      id: "main",
      get title() {
        return ctx.t("tab.title")
      },
      closable: "compact",
    }

    ctx.add(Panel, {
      id: "main",
      region: "side",
      mobile: {
        get title() {
          return ctx.t("mobile.title")
        },
        order: 45,
        kind: "menu",
        icon: "window-analytics",
      },
      list: (input) => (input.open.includes("main") ? [tab] : []),
      render: (props) => <SessionStatsTab session={props.session} />,
    })

    ctx.add(
      Command,
      (): Command => ({
        id: "open",
        title: ctx.t("command.open"),
        run: open,
      }),
    )

    ctx.add(MenuItem, (): MenuItem | undefined => {
      const session = ctx.sessions.current()

      if (!session) return undefined

      return {
        menu: "session.panel",
        id: "open",
        title: ctx.t("menu.open"),
        icon: "window-analytics",
        keybind: `${ctx.id}.open`,
        opened: ctx.layout.state(`${ctx.id}:main`, session) !== "closed",
        run: open,
      }
    })

    // `Page` is undefined on an app that predates plugin pages; the pill then shows a notice instead.
    if (Page !== undefined) {
      ctx.add(Page, {
        id: "stats",
        get title() {
          return ctx.t("page.title")
        },
        render: () => <StatsPage />,
      })
      ctx.add(
        TitlebarItem,
        (): TitlebarItem => ({ id: "stats", label: ctx.t("page.title"), icon: "window-analytics", page: "stats" }),
      )
    }

    if (Page === undefined) {
      ctx.add(
        TitlebarItem,
        (): TitlebarItem => ({
          id: "stats",
          label: ctx.t("page.title"),
          icon: "window-analytics",
          run: () => {
            ctx.toast.show({ title: ctx.t("page.unsupported") })
          },
        }),
      )
    }
  },
})
