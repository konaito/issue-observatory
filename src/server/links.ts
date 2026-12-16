// PR の本文から、issue への参照を抜き出す。DB に触らない純粋な関数だけを置く（test/links.test.ts で確かめる）。
//   closes: Closes・Fixes・Resolves（とその活用）の後に番号か issue の URL
//   refs: Refs か Ref の後に番号か issue の URL。または行全体が番号だけの行
//   mention: 文の途中に番号か issue の URL を書いただけ
// repo の無い #N は、閉じる語か Refs の後なら PR と同じ repo の issue として読む。番号だけの行と文の途中の #N は PR の番号と混ざるので、
// BARE_REF_REPOS にある repo の PR だけで読む。owner/repo#N と issue の URL は repo を問わず数える。

import { repoNames, splitList, type RepoNames } from "./repos"

export type LinkKind = "closes" | "refs" | "mention"
export type Link = { issueRepo: string; issueNumber: number; kind: LinkKind }

const RANK: Record<LinkKind, number> = { closes: 3, refs: 2, mention: 1 }

type Obj = Record<string, any>

export type LinkRules = {
  names: RepoNames
  readsBareRefs: (repo: string) => boolean
  /** 直前の文字列が、#N を数えない語で終わるか */
  isIgnored: (before: string) => boolean
}

// 語の後に許す文字の数（コロン、空白、バッククォート）。語より前まで遡って探さないための上限
const PREFIX_GAP = 10

export function linkRules(env: { REPO_ALIASES?: string; BARE_REF_REPOS?: string; IGNORED_REF_PREFIXES?: string }): LinkRules {
  const names = repoNames(env.REPO_ALIASES)
  const key = (repo: string) => names.storageRepo(repo).toLowerCase()
  const bare = new Set(splitList(env.BARE_REF_REPOS).map(key))
  const ignored = splitList(env.IGNORED_REF_PREFIXES).map((word) => ({
    reach: word.length + PREFIX_GAP,
    ending: new RegExp(`${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[:：]?\\s*\`?\\s*$`, "i"),
  }))
  return {
    names,
    readsBareRefs: (repo) => bare.has(key(repo)),
    isIgnored: (before) => ignored.some(({ reach, ending }) => ending.test(before.slice(-reach))),
  }
}

const KEYWORD = String.raw`\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\b:?\s+`
const REPO_REF = String.raw`([\w.-]+\/[\w.-]+)?#(\d+)(?!\w)`
const URL_REF = String.raw`https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)(?!\w)`

function keywordKind(word: string): LinkKind {
  return /^refs?$/i.test(word) ? "refs" : "closes"
}

export function extractLinks(body: string | null | undefined, prRepo: string, rules: LinkRules): Link[] {
  if (!body) return []
  const bareRefs = rules.readsBareRefs(prRepo)
  const found = new Map<string, { issueRepo: string; issueNumber: number; kind: LinkKind }>()
  const add = (repo: string, n: number, kind: LinkKind) => {
    const issueRepo = rules.names.storageRepo(repo)
    const k = `${issueRepo}#${n}`
    const prev = found.get(k)
    if (!prev || RANK[kind] > RANK[prev.kind]) found.set(k, { issueRepo, issueNumber: n, kind })
  }

  for (const m of body.matchAll(new RegExp(KEYWORD + REPO_REF, "gi"))) add(m[2] ?? prRepo, Number(m[3]), keywordKind(m[1]))
  for (const m of body.matchAll(new RegExp(KEYWORD + URL_REF, "gi"))) add(m[2], Number(m[3]), keywordKind(m[1]))
  for (const line of body.split("\n")) {
    const m = line.trim().replace(/^[-*]\s+/, "").match(/^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/)
    if (m && (m[1] || bareRefs)) add(m[1] ?? prRepo, Number(m[2]), "refs")
  }
  for (const m of body.matchAll(/(?<![\w.\/-])([\w.-]+\/[\w.-]+)#(\d+)(?![\w])/g)) add(m[1], Number(m[2]), "mention")
  for (const m of body.matchAll(new RegExp(URL_REF, "gi"))) add(m[1], Number(m[2]), "mention")
  if (bareRefs) {
    for (const m of body.matchAll(/#(\d+)(?![\w])/g)) {
      const i = m.index ?? 0
      if (/[\w/.&#-]/.test(body[i - 1] ?? "")) continue
      const before = body.slice(0, i)
      if (rules.isIgnored(before)) continue
      if (/\b(PR|pull request)\s*`?\s*$/i.test(before.slice(-16))) continue
      add(prRepo, Number(m[1]), "mention")
    }
  }
  return [...found.values()].sort((a, b) => a.issueRepo.localeCompare(b.issueRepo) || a.issueNumber - b.issueNumber)
}

// links を置き換えるときに読む PR の本文。PR の本文を持たない payload は undefined を返し、links に触らない。
// body が null（本文が空の PR）は "" を返し、links を全部外す。
export function prBodyOf(event: string, payload: Obj): string | undefined {
  const pr: Obj | undefined = payload.pull_request
  if (pr && typeof pr === "object") return "body" in pr ? (typeof pr.body === "string" ? pr.body : "") : undefined
  // PR への issue_comment は、issue の形で PR の本文を持つ
  const issue: Obj | undefined = payload.issue
  if (event === "issue_comment" && issue?.pull_request && "body" in issue) return typeof issue.body === "string" ? issue.body : ""
  return undefined
}
