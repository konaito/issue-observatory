// /stats の計算。DB に触らない純粋な関数だけを置く（test/stats.test.ts で確かめる）。
// 日付は JST（UTC+9、夏時間なし）で区切る。SQLite の localtime には頼らない。

const DAY_MS = 86_400_000
const JST_OFFSET_MS = 9 * 3_600_000

export type Kind = "issue" | "pr"

// items のうち統計に使う列。時刻は GitHub の ISO 8601（UTC）
export type StatItem = {
  key: string
  repo: string
  kind: string
  state: string
  createdAt: string | null
  closedAt: string | null
  mergedAt: string | null
}

export function toMs(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null
  const ms = typeof value === "number" ? value : Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

// JST の日付（YYYY-MM-DD）
export function jstDay(value: string | number): string {
  const ms = toMs(value)
  if (ms === null) throw new Error(`bad time: ${value}`)
  return new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10)
}

// JST の日付の 0:00 を UTC の Unix ミリ秒で
export function jstDayStartMs(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) - JST_OFFSET_MS
}

// from から to まで（両端を含む）の JST の日付
export function dayRange(from: string, to: string): string[] {
  const out: string[] = []
  for (let ms = jstDayStartMs(from); ms <= jstDayStartMs(to); ms += DAY_MS) out.push(jstDay(ms))
  return out
}

// GitHub の時刻と文字列で比べられる形（秒まで、末尾 Z）。toISOString の ".000Z" は "Z" より前に並ぶので削る
export function githubIso(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z")
}

// 集計の窓。最初の日は「windowDays 日前」と「集計を始めた日」の遅いほう。集計を始める前の日は取りこぼしがあるので出さない
export function statsWindow(nowMs: number, collectionStartMs: number | null, windowDays: number) {
  const today = jstDay(nowMs)
  const earliest = jstDay(jstDayStartMs(today) - (windowDays - 1) * DAY_MS)
  const startDay = collectionStartMs === null ? today : [earliest, jstDay(collectionStartMs)].sort()[1]
  const startMs = jstDayStartMs(startDay)
  return { startDay, today, days: dayRange(startDay, today), startMs, startIso: githubIso(startMs) }
}

export type Quantiles = { n: number; median: number | null; p90: number | null }

// 中央値は偶数件なら真ん中2つの平均。p90 は nearest rank（小さい順に並べて ceil(0.9n) 番目）
export function quantiles(values: number[]): Quantiles {
  const v = [...values].sort((a, b) => a - b)
  const n = v.length
  if (n === 0) return { n, median: null, p90: null }
  const median = n % 2 === 1 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2
  return { n, median, p90: v[Math.ceil(0.9 * n) - 1] }
}

export type DailyRow = {
  day: string
  issue: { opened: number; closed: number }
  // closed は merge されずに閉じた PR
  pr: { opened: number; merged: number; closed: number }
}

// 日ごとの件数。item のいまの状態から数えるので、reopen してから閉じ直した item は最後の close だけを数える
export function dailyCounts(rows: StatItem[], days: string[]): DailyRow[] {
  const byDay = new Map<string, DailyRow>(days.map((day) => [day, { day, issue: { opened: 0, closed: 0 }, pr: { opened: 0, merged: 0, closed: 0 } }]))
  const at = (t: string | null) => (t ? byDay.get(jstDay(t)) : undefined)
  for (const r of rows) {
    if (r.kind === "issue") {
      const o = at(r.createdAt)
      if (o) o.issue.opened++
      const c = at(r.closedAt)
      if (c) c.issue.closed++
    } else if (r.kind === "pr") {
      const o = at(r.createdAt)
      if (o) o.pr.opened++
      if (r.mergedAt) {
        const m = at(r.mergedAt)
        if (m) m.pr.merged++
      } else {
        const c = at(r.closedAt)
        if (c) c.pr.closed++
      }
    }
  }
  return days.map((d) => byDay.get(d)!)
}

// close までの時間（秒）。issue は created_at→closed_at、PR は created_at→merged_at。終わりの時刻が startMs 以降のものだけ
export function closeDurations(rows: StatItem[], startMs: number): Record<Kind, number[]> {
  const out: Record<Kind, number[]> = { issue: [], pr: [] }
  for (const r of rows) {
    const created = toMs(r.createdAt)
    const end = toMs(r.kind === "issue" ? r.closedAt : r.kind === "pr" ? r.mergedAt : null)
    if (created === null || end === null || end < startMs || end < created) continue
    out[r.kind as Kind].push(Math.round((end - created) / 1000))
  }
  return out
}

export type OpenRow = { day: string; issue: number; pr: number }

// 日ごとの終わり（今日は nowMs）に open だった件数。created_at があり、closed_at が無いかその時刻より後の item を数える。
// 閉じているのに closed_at が分からない item と deleted は数えない（いつまで open だったか分からない）
export function openSeries(rows: StatItem[], days: string[], nowMs: number): OpenRow[] {
  const spans = rows.flatMap((r) => {
    const created = toMs(r.createdAt)
    if (created === null || (r.kind !== "issue" && r.kind !== "pr")) return []
    if (r.state === "open") return [{ kind: r.kind as Kind, created, closed: null as number | null }]
    const closed = toMs(r.closedAt)
    return r.state === "deleted" || closed === null ? [] : [{ kind: r.kind as Kind, created, closed }]
  })
  return days.map((day) => {
    const end = Math.min(jstDayStartMs(day) + DAY_MS, nowMs)
    const row: OpenRow = { day, issue: 0, pr: 0 }
    for (const s of spans) if (s.created <= end && (s.closed === null || s.closed > end)) row[s.kind]++
    return row
  })
}

export type RepoRow = {
  repo: string
  events: number
  issueOpened: number
  issueClosed: number
  prOpened: number
  prMerged: number
  prClosed: number
  openIssue: number
  openPr: number
}

// repo ごと。item の件数は窓（startMs 以降）の中、open はいま、events は events の窓の件数
export function repoBreakdown(rows: StatItem[], eventCounts: { repo: string | null; n: number }[], startMs: number): RepoRow[] {
  const map = new Map<string, RepoRow>()
  const get = (repo: string) => {
    let r = map.get(repo)
    if (!r) map.set(repo, (r = { repo, events: 0, issueOpened: 0, issueClosed: 0, prOpened: 0, prMerged: 0, prClosed: 0, openIssue: 0, openPr: 0 }))
    return r
  }
  const inWindow = (t: string | null) => {
    const ms = toMs(t)
    return ms !== null && ms >= startMs
  }
  for (const it of rows) {
    const r = get(it.repo)
    if (it.kind === "issue") {
      if (inWindow(it.createdAt)) r.issueOpened++
      if (inWindow(it.closedAt)) r.issueClosed++
      if (it.state === "open") r.openIssue++
    } else if (it.kind === "pr") {
      if (inWindow(it.createdAt)) r.prOpened++
      if (it.mergedAt) {
        if (inWindow(it.mergedAt)) r.prMerged++
      } else if (inWindow(it.closedAt)) r.prClosed++
      if (it.state === "open") r.openPr++
    }
  }
  for (const e of eventCounts) get(e.repo ?? "(repo なし)").events += e.n
  return [...map.values()].sort((a, b) => b.events - a.events || a.repo.localeCompare(b.repo))
}

export type ActorRow = { actor: string; bot: boolean; issue: number; pr: number; other: number; total: number }

// actor（events.actor、webhook の sender）ごとのイベント数。login が [bot] で終われば bot
export function actorBreakdown(counts: { actor: string | null; kind: string | null; n: number }[]): ActorRow[] {
  const map = new Map<string, ActorRow>()
  for (const c of counts) {
    const actor = c.actor ?? "(不明)"
    let r = map.get(actor)
    if (!r) map.set(actor, (r = { actor, bot: isBot(actor), issue: 0, pr: 0, other: 0, total: 0 }))
    if (c.kind === "issue") r.issue += c.n
    else if (c.kind === "pr") r.pr += c.n
    else r.other += c.n
    r.total += c.n
  }
  return [...map.values()].sort((a, b) => b.total - a.total || a.actor.localeCompare(b.actor))
}

export function isBot(login: string): boolean {
  return login.endsWith("[bot]")
}

// 秒を「2日3時間」「5時間12分」「30分」「45秒」の形に
export function formatDuration(sec: number | null): string {
  if (sec === null) return ""
  const s = Math.round(sec)
  if (s < 60) return `${s}秒`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}分`
  const h = Math.floor(m / 60)
  if (h < 48) return m % 60 ? `${h}時間${m % 60}分` : `${h}時間`
  const d = Math.floor(h / 24)
  return h % 24 ? `${d}日${h % 24}時間` : `${d}日`
}
