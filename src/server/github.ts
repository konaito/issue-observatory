// GitHub の webhook を確かめて、積む行の形に直す。DB に触らない純粋な関数だけを置く（test/github.test.ts で確かめる）。
import type { RepoNames } from "./repos"

const encoder = new TextEncoder()

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

// X-Hub-Signature-256 は "sha256=" に、生の本文の HMAC-SHA256（鍵は webhook secret）の16進を付けた値
export async function signBody(secret: string, raw: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return `sha256=${toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(raw)))}`
}

export async function verifySignature(secret: string, raw: string, header: string | undefined | null): Promise<boolean> {
  if (!header || !header.startsWith("sha256=")) return false
  const expected = await signBody(secret, raw)
  if (expected.length !== header.length) return false
  // 長さが同じ文字列を最後まで比べ、早く抜けない
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ header.charCodeAt(i)
  return diff === 0
}

export function parseAllowed(list: string | undefined): Set<string> {
  return new Set(
    (list ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  )
}

type Obj = Record<string, any>

export type Summary = {
  action: string | null
  installationId: number | null
  account: string | null
  repo: string | null
  number: number | null
  kind: "issue" | "pr" | null
  title: string | null
  state: string | null
  actor: string | null
  itemUpdatedAt: string | null
  url: string | null
  author: string | null
  // 統計に使う時刻（ISO 8601）。closedAt と mergedAt は、payload にキーが無ければ undefined（不明なので items の値を上書きしない）、
  // キーがあって値が null なら null（reopen で閉じていない）
  createdAt: string | null
  closedAt: string | null | undefined
  mergedAt: string | null | undefined
}

function optionalTime(obj: Obj | undefined, key: string): string | null | undefined {
  if (!obj || !(key in obj)) return undefined
  return typeof obj[key] === "string" ? obj[key] : null
}

// installation と installation_repositories は App への出入りを知らせるイベント
export function isInstallationEvent(event: string): boolean {
  return event === "installation" || event === "installation_repositories"
}

export function summarize(event: string, payload: Obj, names: RepoNames): Summary {
  const repository: Obj | undefined = payload.repository
  const account: string | null =
    payload.installation?.account?.login ?? repository?.owner?.login ?? payload.organization?.login ?? null
  // issue_comment は PR へのコメントでも issue の形で来る。issue.pull_request があれば PR として扱う
  const issue: Obj | undefined = payload.issue
  const pr: Obj | undefined = payload.pull_request
  const target = pr ?? issue
  let kind: Summary["kind"] = null
  if (pr) kind = "pr"
  else if (issue) kind = issue.pull_request ? "pr" : "issue"

  let state: string | null = target?.state ?? null
  if (target && (target.merged === true || target.merged_at || target.pull_request?.merged_at)) state = "merged"
  if (event === "issues" && payload.action === "deleted") state = "deleted"
  // 別の repo へ移した issue。GitHub は元の issue を state: open のまま送るので、移した元の行は open から外す
  if (event === "issues" && payload.action === "transferred") state = "transferred"

  return {
    action: typeof payload.action === "string" ? payload.action : null,
    installationId: typeof payload.installation?.id === "number" ? payload.installation.id : null,
    account: account ? String(account) : null,
    repo: typeof repository?.full_name === "string" ? names.storageRepo(repository.full_name) : null,
    number: typeof target?.number === "number" ? target.number : null,
    kind,
    title: target?.title ?? null,
    state,
    actor: payload.sender?.login ?? null,
    itemUpdatedAt: target?.updated_at ?? null,
    url: target?.html_url ?? null,
    author: target?.user?.login ?? null,
    createdAt: typeof target?.created_at === "string" ? target.created_at : null,
    closedAt: optionalTime(target, "closed_at"),
    // PR は pull_request.merged_at、PR への issue_comment は issue.pull_request.merged_at。issue には merge が無い
    mergedAt: pr ? optionalTime(pr, "merged_at") : issue?.pull_request ? optionalTime(issue.pull_request, "merged_at") : kind === "issue" ? null : undefined,
  }
}

export type Meta = { labels: string[]; assignees: string[]; body: string | null }

// issue・PR の中身（ラベル、assignee、本文）。labels のキーが無い payload（中身の分からない形）は undefined を返し、item_meta に触らない
export function metaOf(target: Obj | undefined | null): Meta | undefined {
  if (!target || typeof target !== "object" || !Array.isArray(target.labels)) return undefined
  const names = (list: unknown, key: string) =>
    Array.isArray(list) ? list.map((x: any) => (typeof x === "string" ? x : x?.[key])).filter((x): x is string => typeof x === "string") : []
  return {
    labels: names(target.labels, "name"),
    assignees: names(target.assignees, "login"),
    body: typeof target.body === "string" ? target.body : null,
  }
}

// webhook の issue か PR の本体（PR への issue_comment は issue の形）
export function targetOf(payload: Obj): Obj | undefined {
  return payload.pull_request ?? payload.issue
}

export type Transfer = { repo: string; number: number; summary: Summary; meta: Meta | undefined }

// issues.transferred の移し先。changes.new_issue と changes.new_repository から、移し先の issue を opened と同じ形にする。
// 移し先にも issues.opened が届くが、届く順は前後するので、ここでも移し先の行を書く（updated_at が古ければ上書きされない）
export function transferTarget(event: string, payload: Obj, names: RepoNames): Transfer | undefined {
  if (event !== "issues" || payload.action !== "transferred") return undefined
  const newIssue: Obj | undefined = payload.changes?.new_issue
  const newRepo: Obj | undefined = payload.changes?.new_repository
  if (!newIssue || typeof newRepo?.full_name !== "string" || typeof newIssue.number !== "number") return undefined
  const summary = summarize("issues", { ...payload, action: "transferred", repository: newRepo, issue: newIssue, changes: undefined }, names)
  // 移し先の issue は transferred ではなく、届いたままの状態で積む
  summary.state = newIssue.state ?? null
  return { repo: summary.repo!, number: newIssue.number, summary, meta: metaOf(newIssue) }
}

export function itemKey(repo: string, number: number): string {
  return `${repo}#${number}`
}
