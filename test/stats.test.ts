import { describe, expect, test } from "bun:test"
import {
  actorBreakdown,
  closeDurations,
  dailyCounts,
  dayRange,
  formatDuration,
  githubIso,
  jstDay,
  jstDayStartMs,
  openSeries,
  quantiles,
  repoBreakdown,
  statsWindow,
  type StatItem,
} from "../src/server/stats"

const item = (p: Partial<StatItem> & Pick<StatItem, "kind" | "state">): StatItem => ({
  key: p.key ?? "o/r#1",
  repo: p.repo ?? "o/r",
  createdAt: null,
  closedAt: null,
  mergedAt: null,
  ...p,
})

describe("JST の日付", () => {
  test("UTC 14:59:59 は同じ日、15:00:00 から翌日", () => {
    expect(jstDay("2026-12-10T14:59:59Z")).toBe("2026-12-10")
    expect(jstDay("2026-12-10T15:00:00Z")).toBe("2026-12-11")
    expect(jstDay(Date.parse("2026-12-10T15:00:00Z") - 1)).toBe("2026-12-10")
  })
  test("日の始まりは前日 15:00 UTC", () => {
    expect(new Date(jstDayStartMs("2026-12-11")).toISOString()).toBe("2026-12-10T15:00:00.000Z")
  })
  test("dayRange は両端を含み、月をまたぐ", () => {
    expect(dayRange("2026-11-29", "2026-12-02")).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"])
    expect(dayRange("2026-12-11", "2026-12-11")).toEqual(["2026-12-11"])
  })
  test("githubIso はミリ秒を削って GitHub の形と文字列で比べられる", () => {
    const ms = Date.parse("2026-12-10T15:00:00.000Z")
    expect(githubIso(ms)).toBe("2026-12-10T15:00:00Z")
    expect("2026-12-10T15:00:00Z" >= githubIso(ms)).toBe(true)
    expect("2026-12-10T14:59:59Z" >= githubIso(ms)).toBe(false)
  })
})

describe("statsWindow", () => {
  const now = Date.parse("2026-12-11T11:00:00Z") // JST 12-11 20:00
  test("集計を始めた日が窓より新しければ、そこから", () => {
    const w = statsWindow(now, Date.parse("2026-12-10T21:00:00Z"), 30) // JST 12-11 06:00
    expect(w.days).toEqual(["2026-12-11"])
    expect(w.startIso).toBe("2026-12-10T15:00:00Z")
  })
  test("集計を始めた日が古ければ windowDays 日分", () => {
    const w = statsWindow(now, Date.parse("2026-10-01T00:00:00Z"), 7)
    expect(w.days).toEqual(["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"])
  })
  test("まだ何も無ければ今日だけ", () => {
    expect(statsWindow(now, null, 30).days).toEqual(["2026-12-11"])
  })
})

describe("quantiles", () => {
  test("0件は空", () => expect(quantiles([])).toEqual({ n: 0, median: null, p90: null }))
  test("1件は中央値も p90 もその値", () => expect(quantiles([5])).toEqual({ n: 1, median: 5, p90: 5 }))
  test("2件の中央値は平均、p90 は大きいほう", () => expect(quantiles([10, 2])).toEqual({ n: 2, median: 6, p90: 10 }))
  test("3件の p90 は3番目（nearest rank）", () => expect(quantiles([1800, 258600, 1200])).toEqual({ n: 3, median: 1800, p90: 258600 }))
  test("10件の p90 は9番目、11件は10番目", () => {
    expect(quantiles([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).p90).toBe(9)
    expect(quantiles([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]).p90).toBe(10)
    expect(quantiles([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]).median).toBe(6)
  })
})

describe("dailyCounts", () => {
  const days = ["2026-12-10", "2026-12-11"]
  test("JST の日付ごとに opened、closed、merged を分ける", () => {
    const rows = [
      item({ kind: "issue", state: "closed", createdAt: "2026-12-10T14:59:59Z", closedAt: "2026-12-10T15:00:00Z" }),
      item({ kind: "issue", state: "open", createdAt: "2026-12-11T00:00:00Z" }),
      item({ kind: "pr", state: "merged", createdAt: "2026-12-10T01:00:00Z", closedAt: "2026-12-11T01:00:00Z", mergedAt: "2026-12-11T01:00:00Z" }),
      item({ kind: "pr", state: "closed", createdAt: "2026-12-11T01:00:00Z", closedAt: "2026-12-11T02:00:00Z" }),
      // 窓より前に作られた item は opened に数えないが、窓の中の close は数える
      item({ kind: "issue", state: "closed", createdAt: "2026-12-01T00:00:00Z", closedAt: "2026-12-11T03:00:00Z" }),
      // 作られた時刻が分からない item は opened に数えない
      item({ kind: "issue", state: "open" }),
    ]
    expect(dailyCounts(rows, days)).toEqual([
      { day: "2026-12-10", issue: { opened: 1, closed: 0 }, pr: { opened: 1, merged: 0, closed: 0 } },
      { day: "2026-12-11", issue: { opened: 1, closed: 2 }, pr: { opened: 1, merged: 1, closed: 1 } },
    ])
  })
})

describe("closeDurations", () => {
  const start = Date.parse("2026-12-10T15:00:00Z")
  test("issue は closed_at、PR は merged_at までの秒。窓より前に終わったもの、merge されていない PR は入れない", () => {
    const rows = [
      item({ kind: "issue", state: "closed", createdAt: "2026-12-11T00:00:00Z", closedAt: "2026-12-11T00:30:00Z" }),
      item({ kind: "issue", state: "closed", createdAt: "2026-12-01T00:00:00Z", closedAt: "2026-12-10T14:00:00Z" }),
      item({ kind: "pr", state: "merged", createdAt: "2026-12-11T00:00:00Z", closedAt: "2026-12-11T02:00:00Z", mergedAt: "2026-12-11T02:00:00Z" }),
      item({ kind: "pr", state: "closed", createdAt: "2026-12-11T00:00:00Z", closedAt: "2026-12-11T03:00:00Z" }),
      item({ kind: "issue", state: "closed", closedAt: "2026-12-11T00:30:00Z" }),
    ]
    expect(closeDurations(rows, start)).toEqual({ issue: [1800], pr: [7200] })
  })
})

describe("openSeries", () => {
  const days = ["2026-12-10", "2026-12-11"]
  const now = Date.parse("2026-12-11T11:00:00Z")
  test("日の終わりに open だった件数。今日はいまの時点", () => {
    const rows = [
      // 12-10 に作られ 12-11 に閉じた: 12-10 の終わりは open、12-11 は閉じている
      item({ kind: "issue", state: "closed", createdAt: "2026-12-09T00:00:00Z", closedAt: "2026-12-11T01:00:00Z" }),
      // いまも open
      item({ kind: "issue", state: "open", createdAt: "2026-12-10T10:00:00Z" }),
      // 12-11 に作られた PR は 12-10 の終わりには無い
      item({ kind: "pr", state: "open", createdAt: "2026-12-11T05:00:00Z" }),
      // ちょうど日の終わりに閉じたものは、その日の終わりには open でない
      item({ kind: "pr", state: "merged", createdAt: "2026-12-09T00:00:00Z", closedAt: "2026-12-10T15:00:00Z", mergedAt: "2026-12-10T15:00:00Z" }),
      // 閉じた時刻が分からないもの、deleted、作られた時刻が分からないものは数えない
      item({ kind: "issue", state: "closed", createdAt: "2026-12-09T00:00:00Z" }),
      item({ kind: "issue", state: "deleted", createdAt: "2026-12-09T00:00:00Z" }),
      item({ kind: "issue", state: "open" }),
    ]
    expect(openSeries(rows, days, now)).toEqual([
      { day: "2026-12-10", issue: 2, pr: 0 },
      { day: "2026-12-11", issue: 1, pr: 1 },
    ])
  })
  test("いまより後に作られた（時計のずれ）item は今日に数えない", () => {
    expect(openSeries([item({ kind: "issue", state: "open", createdAt: "2026-12-11T12:00:00Z" })], ["2026-12-11"], now)).toEqual([
      { day: "2026-12-11", issue: 0, pr: 0 },
    ])
  })
})

describe("内訳", () => {
  test("repo ごと: 窓の中の件数、いま open の件数、events の件数", () => {
    const start = Date.parse("2026-12-10T15:00:00Z")
    const rows = [
      item({ repo: "a/x", kind: "issue", state: "open", createdAt: "2026-12-11T00:00:00Z" }),
      item({ repo: "a/x", kind: "issue", state: "closed", createdAt: "2026-12-01T00:00:00Z", closedAt: "2026-12-11T00:00:00Z" }),
      item({ repo: "a/y", kind: "pr", state: "merged", createdAt: "2026-12-11T00:00:00Z", closedAt: "2026-12-11T01:00:00Z", mergedAt: "2026-12-11T01:00:00Z" }),
      item({ repo: "a/y", kind: "pr", state: "closed", createdAt: "2026-12-11T00:00:00Z", closedAt: "2026-12-11T01:00:00Z" }),
      item({ repo: "a/y", kind: "pr", state: "open", createdAt: "2026-12-11T00:00:00Z" }),
    ]
    const out = repoBreakdown(rows, [{ repo: "a/y", n: 9 }, { repo: "a/x", n: 4 }, { repo: null, n: 1 }], start)
    expect(out.map((r) => r.repo)).toEqual(["a/y", "a/x", "(repo なし)"])
    expect(out[0]).toEqual({ repo: "a/y", events: 9, issueOpened: 0, issueClosed: 0, prOpened: 3, prMerged: 1, prClosed: 1, openIssue: 0, openPr: 1 })
    expect(out[1]).toEqual({ repo: "a/x", events: 4, issueOpened: 1, issueClosed: 1, prOpened: 0, prMerged: 0, prClosed: 0, openIssue: 1, openPr: 0 })
  })
  test("actor ごと: [bot] で終わる login は bot", () => {
    const out = actorBreakdown([
      { actor: "example", kind: "issue", n: 3 },
      { actor: "example", kind: "pr", n: 2 },
      { actor: "github-actions[bot]", kind: "pr", n: 7 },
      { actor: "example", kind: null, n: 1 },
      { actor: "bot-like", kind: "issue", n: 1 },
    ])
    expect(out).toEqual([
      { actor: "github-actions[bot]", bot: true, issue: 0, pr: 7, other: 0, total: 7 },
      { actor: "example", bot: false, issue: 3, pr: 2, other: 1, total: 6 },
      { actor: "bot-like", bot: false, issue: 1, pr: 0, other: 0, total: 1 },
    ])
  })
})

describe("formatDuration", () => {
  test("単位をそろえる", () => {
    expect(formatDuration(null)).toBe("")
    expect(formatDuration(45)).toBe("45秒")
    expect(formatDuration(1800)).toBe("30分")
    expect(formatDuration(3 * 3600 + 12 * 60)).toBe("3時間12分")
    expect(formatDuration(47 * 3600)).toBe("47時間")
    expect(formatDuration((72 * 60 - 10) * 60)).toBe("2日23時間")
    expect(formatDuration(3 * 86400)).toBe("3日")
  })
})
