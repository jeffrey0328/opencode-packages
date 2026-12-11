import { formatDuration } from "./calc"

export function createStatsFormatter(locale: string) {
  const integer = new Intl.NumberFormat(locale)
  const rate1 = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const rate2 = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 })

  const clock = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })

  const dateTime = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })

  return {
    count(value: number | undefined) {
      if (value === undefined) return "—"

      return integer.format(Math.round(value))
    },
    rate1(value: number | undefined) {
      if (value === undefined) return "—"

      return rate1.format(value)
    },
    rate2(value: number | undefined) {
      if (value === undefined) return "—"

      return rate2.format(value)
    },
    percent(value: number | undefined) {
      if (value === undefined) return "—"

      return percent.format(value)
    },
    clock(value: number | undefined) {
      if (value === undefined) return "—"

      return clock.format(value)
    },
    dateTime(value: number | undefined) {
      if (value === undefined) return "—"

      return dateTime.format(value)
    },
    duration(ms: number | undefined) {
      if (ms === undefined) return "—"

      return formatDuration(ms)
    },
  }
}
