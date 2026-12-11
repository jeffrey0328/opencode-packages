import { expect, test } from "bun:test"
import { createStatsFormatter } from "./format"

test("missing values print a dash, never an estimate", () => {
  const format = createStatsFormatter("en-US")

  expect(format.count(undefined)).toBe("—")
  expect(format.rate1(undefined)).toBe("—")
  expect(format.rate2(undefined)).toBe("—")
  expect(format.percent(undefined)).toBe("—")
  expect(format.clock(undefined)).toBe("—")
  expect(format.dateTime(undefined)).toBe("—")
  expect(format.duration(undefined)).toBe("—")
})

test("counts round to whole numbers with the locale's grouping", () => {
  const format = createStatsFormatter("en-US")

  expect(format.count(1234.6)).toBe("1,235")
  expect(format.count(0)).toBe("0")
})

test("rates keep one or two decimals and percentages one", () => {
  const format = createStatsFormatter("en-US")

  expect(format.rate1(25)).toBe("25.0")
  expect(format.rate2(25.456)).toBe("25.46")
  expect(format.percent(0.4567)).toBe("45.7%")
})

test("durations reuse the panel's formatter", () => {
  const format = createStatsFormatter("en-US")

  expect(format.duration(90_000)).toBe("1min30s")
})

test("date and time include the date, unlike the clock", () => {
  const format = createStatsFormatter("en-US")
  const at = new Date(2026, 0, 2, 3, 4, 5).getTime()

  expect(format.dateTime(at)).toContain("2026")
  expect(format.clock(at)).not.toContain("2026")
})
