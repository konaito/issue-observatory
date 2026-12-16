// GET /api/items: 全 repo の issue と PR のいまの状態を JSON で返す（items と item_meta の join）。Access の裏で、
// 人のブラウザと、ACCESS_API_CLIENT_IDS にあるサービストークンが読む（middleware/01.access.ts）。
//   ?repo=<owner/repo>[,<owner/repo>...]  省くと全 repo。REPO_ALIASES の2つの名前は同じ repo として引く
//   &state=open|closed|merged|deleted|transferred|all  既定 open
//   &kind=issue|pr|all  既定 issue
//   &label=<名前>  複数書くと全部が付いたもの
//   &assignee=<login>  複数書くと全員が付いたもの
//   &body=1  本文も返す（既定は返さない）
//   &limit=<N>  既定と上限は 2000。超えた分は返さず truncated: true にする（ページ送りは無い）
// 並びは GitHub の updated_at の新しい順。labels と assignees が null の行は、中身（item_meta）をまだ受けていない行。
import { itemMeta, items } from "@schema"
import { defineHandler } from "void"
import { and, db, desc, eq, inArray, sql, type SQL } from "void/db"
import { repoNames } from "../../src/server/repos"

const STATES = new Set(["open", "closed", "merged", "deleted", "transferred"])
const KINDS = new Set(["issue", "pr"])
const LIMIT_DEFAULT = 2000
const LIMIT_MAX = 2000

function parseJsonList(s: string | null): string[] | null {
  if (s === null) return null
  try {
    const v = JSON.parse(s)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null
  } catch {
    return null
  }
}

export const GET = defineHandler(async (c) => {
  const { displayRepo, storageRepo } = repoNames((c.env as { REPO_ALIASES?: string }).REPO_ALIASES)
  const q = (name: string) => c.req.queries(name) ?? []
  const repos = q("repo")
    .flatMap((r) => r.split(","))
    .map((r) => r.trim())
    .filter(Boolean)
  if (repos.some((r) => !/^[\w.-]+\/[\w.-]+$/.test(r))) return c.json({ error: "repo は owner/repo" }, 400)
  const state = c.req.query("state") ?? "open"
  if (state !== "all" && !STATES.has(state)) return c.json({ error: "state は open、closed、merged、deleted、transferred、all" }, 400)
  const kind = c.req.query("kind") ?? "issue"
  if (kind !== "all" && !KINDS.has(kind)) return c.json({ error: "kind は issue、pr、all" }, 400)
  const labels = q("label").filter(Boolean)
  const assignees = q("assignee").filter(Boolean)
  const withBody = c.req.query("body") === "1"
  const limitParam = c.req.query("limit")
  const limit = limitParam === undefined ? LIMIT_DEFAULT : Number(limitParam)
  if (!Number.isInteger(limit) || limit <= 0 || limit > LIMIT_MAX) return c.json({ error: `limit は 1 から ${LIMIT_MAX} の整数` }, 400)

  const where: SQL[] = []
  if (repos.length > 0) where.push(inArray(items.repo, [...new Set(repos.map(storageRepo))]))
  if (state !== "all") where.push(eq(items.state, state))
  if (kind !== "all") where.push(eq(items.kind, kind))
  for (const l of labels) where.push(sql`EXISTS (SELECT 1 FROM json_each(${itemMeta.labels}) WHERE value = ${l})`)
  for (const a of assignees) where.push(sql`EXISTS (SELECT 1 FROM json_each(${itemMeta.assignees}) WHERE value = ${a})`)

  const rows = await db
    .select({
      repo: items.repo,
      number: items.number,
      kind: items.kind,
      title: items.title,
      state: items.state,
      url: items.url,
      author: items.author,
      createdAt: items.createdAt,
      updatedAt: items.updatedAt,
      closedAt: items.closedAt,
      labels: itemMeta.labels,
      assignees: itemMeta.assignees,
      body: withBody ? itemMeta.body : sql<null>`NULL`,
    })
    .from(items)
    .leftJoin(itemMeta, eq(itemMeta.key, items.key))
    .where(where.length > 0 ? and(...where) : undefined)
    .orderBy(desc(items.updatedAt), items.repo, items.number)
    .limit(limit + 1)

  const truncated = rows.length > limit
  const out = rows.slice(0, limit).map((r) => ({
    repo: displayRepo(r.repo),
    number: r.number,
    kind: r.kind,
    title: r.title,
    state: r.state,
    url: r.url,
    author: r.author,
    labels: parseJsonList(r.labels),
    assignees: parseJsonList(r.assignees),
    created_at: r.createdAt,
    updated_at: r.updatedAt,
    closed_at: r.closedAt,
    ...(withBody && { body: r.body }),
  }))
  return c.json({ items: out, count: out.length, truncated })
})
