// GET /api/links: issue と PR の繋がりを JSON で返す（links 表と items の join）。Access の裏で、
// 人のブラウザと、ACCESS_API_CLIENT_IDS にあるサービストークンが読む（middleware/01.access.ts）。
//   ?issue=<N>            issue N を指す PR の一覧。issue の repo は &repo= で渡す。省くと DEFAULT_ISSUE_REPO
//   ?pr=<owner/repo#N>    その PR の本文が指している issue の一覧
// REPO_ALIASES の2つの名前は同じ repo として引き、返す名前は shown にそろえる（src/server/repos.ts）。
// links にあるのは App が受けた webhook の分だけ。App を入れる前の PR は無い（README）。
import { items, links } from "@schema"
import { defineHandler } from "void"
import { and, asc, db, desc, eq, sql } from "void/db"
import { itemKey } from "../../src/server/github"
import { repoNames } from "../../src/server/repos"

const KIND_ORDER: Record<string, number> = { closes: 0, refs: 1, mention: 2 }
// items.key は "<owner>/<repo>#<number>"
const prItemKey = sql`${links.prRepo} || '#' || ${links.prNumber}`

export const GET = defineHandler(async (c) => {
  const env = c.env as { REPO_ALIASES?: string; DEFAULT_ISSUE_REPO?: string }
  const { displayRepo, storageRepo } = repoNames(env.REPO_ALIASES)
  const issueParam = c.req.query("issue")
  const prParam = c.req.query("pr")
  if (issueParam !== undefined) {
    const repoParam = c.req.query("repo") ?? (env.DEFAULT_ISSUE_REPO || undefined)
    if (repoParam === undefined) return c.json({ error: "issue には repo=<owner/repo> も付ける" }, 400)
    const repo = storageRepo(repoParam)
    const number = Number(issueParam)
    if (!Number.isInteger(number) || number <= 0) return c.json({ error: "issue は正の整数" }, 400)
    const rows = await db
      .select({
        repo: links.prRepo,
        number: links.prNumber,
        kind: links.kind,
        title: items.title,
        state: items.state,
        url: items.url,
        updatedAt: items.updatedAt,
      })
      .from(links)
      .leftJoin(items, eq(items.key, prItemKey))
      .where(and(eq(links.issueRepo, repo), eq(links.issueNumber, number)))
      .orderBy(desc(items.updatedAt))
    // closes、refs、mention の順。同じ種類の中は更新の新しい順
    const prs = rows
      .map(({ updatedAt, ...r }) => ({ ...r, repo: displayRepo(r.repo), state: r.state ?? "unknown", updated_at: updatedAt }))
      .sort((a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9))
    return c.json({ issue: { repo: displayRepo(repo), number }, prs })
  }
  if (prParam !== undefined) {
    const m = prParam.match(/^([\w.-]+\/[\w.-]+)#(\d+)$/)
    if (!m) return c.json({ error: "pr は owner/repo#N" }, 400)
    const repo = storageRepo(m[1])
    const number = Number(m[2])
    const pr = await db
      .select({ title: items.title, state: items.state, url: items.url, updatedAt: items.updatedAt })
      .from(items)
      .where(eq(items.key, itemKey(repo, number)))
      .get()
    const rows = await db
      .select({ repo: links.issueRepo, number: links.issueNumber, kind: links.kind })
      .from(links)
      .where(and(eq(links.prRepo, repo), eq(links.prNumber, number)))
      .orderBy(asc(links.issueRepo), asc(links.issueNumber))
    return c.json({
      pr: { repo: displayRepo(repo), number, title: pr?.title ?? null, state: pr?.state ?? "unknown", url: pr?.url ?? null, updated_at: pr?.updatedAt ?? null },
      issues: rows.map((r) => ({ ...r, repo: displayRepo(r.repo) })),
    })
  }
  return c.json({ error: "issue=<N> か pr=<owner/repo#N> を付ける" }, 400)
})
