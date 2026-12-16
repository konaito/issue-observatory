import { describe, expect, test } from "bun:test"
import { metaOf, parseAllowed, signBody, summarize as summarizeWith, targetOf, transferTarget as transferTargetWith, verifySignature } from "../src/server/github"
import { repoNames } from "../src/server/repos"
import transferred from "./fixtures/issues-transferred.json"

const names = repoNames("example/old-name=example/new-name")
const summarize = (event: string, payload: Record<string, any>) => summarizeWith(event, payload, names)
const transferTarget = (event: string, payload: Record<string, any>) => transferTargetWith(event, payload, names)

describe("verifySignature", () => {
  // GitHub の docs の例（secret "It's a Secret to Everybody"、本文 "Hello, World!"）
  const secret = "It's a Secret to Everybody"
  const body = "Hello, World!"
  const known = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17"
  test("docs の既知の値と一致する", async () => {
    expect(await signBody(secret, body)).toBe(known)
    expect(await verifySignature(secret, body, known)).toBe(true)
  })
  test("署名なし・違う署名・違う本文は通さない", async () => {
    expect(await verifySignature(secret, body, undefined)).toBe(false)
    expect(await verifySignature(secret, body, "")).toBe(false)
    expect(await verifySignature(secret, body, known.replace("7", "8"))).toBe(false)
    expect(await verifySignature(secret, body + " ", known)).toBe(false)
    expect(await verifySignature("other", body, known)).toBe(false)
  })
})

describe("summarize", () => {
  const repository = { full_name: "example/x", owner: { login: "example" } }
  test("issues.opened", () => {
    const s = summarize("issues", {
      action: "opened",
      installation: { id: 9 },
      repository,
      sender: { login: "example" },
      issue: { number: 3, title: "t", state: "open", updated_at: "2026-12-11T00:00:00Z", html_url: "u", user: { login: "a" } },
    })
    expect(s).toMatchObject({ kind: "issue", repo: "example/x", number: 3, state: "open", account: "example", installationId: 9 })
  })
  test("PR への issue_comment は pr", () => {
    const s = summarize("issue_comment", { action: "created", repository, issue: { number: 4, title: "p", state: "open", pull_request: { url: "x" } } })
    expect(s.kind).toBe("pr")
  })
  test("merged の PR は merged", () => {
    const s = summarize("pull_request", { action: "closed", repository, pull_request: { number: 5, title: "p", state: "closed", merged: true } })
    expect(s.state).toBe("merged")
  })
  test("installation は installation.account を見る", () => {
    const s = summarize("installation", { action: "created", installation: { id: 1, account: { login: "Someone" } } })
    expect(s).toMatchObject({ account: "Someone", installationId: 1, kind: null })
  })
  test("統計の時刻: issue の created_at と closed_at、issue に merge は無い", () => {
    const s = summarize("issues", {
      action: "closed",
      repository,
      issue: { number: 3, title: "t", state: "closed", created_at: "2026-12-10T00:00:00Z", closed_at: "2026-12-11T00:00:00Z", updated_at: "2026-12-11T00:00:00Z" },
    })
    expect(s).toMatchObject({ createdAt: "2026-12-10T00:00:00Z", closedAt: "2026-12-11T00:00:00Z", mergedAt: null })
  })
  test("統計の時刻: merged の PR は pull_request.merged_at、reopen は closed_at が null", () => {
    const merged = summarize("pull_request", {
      action: "closed",
      repository,
      pull_request: { number: 5, title: "p", state: "closed", merged: true, created_at: "a", closed_at: "b", merged_at: "b" },
    })
    expect(merged).toMatchObject({ createdAt: "a", closedAt: "b", mergedAt: "b" })
    const reopened = summarize("pull_request", { action: "reopened", repository, pull_request: { number: 5, title: "p", state: "open", created_at: "a", closed_at: null, merged_at: null } })
    expect(reopened).toMatchObject({ closedAt: null, mergedAt: null })
  })
  test("統計の時刻: PR への issue_comment は issue.pull_request.merged_at を読む", () => {
    const s = summarize("issue_comment", {
      action: "created",
      repository,
      issue: { number: 4, title: "p", state: "closed", created_at: "a", closed_at: "b", pull_request: { url: "x", merged_at: "b" } },
    })
    expect(s).toMatchObject({ kind: "pr", createdAt: "a", closedAt: "b", mergedAt: "b" })
  })
  test("統計の時刻: payload にキーが無ければ undefined（items の値を上書きしない）", () => {
    const s = summarize("pull_request_review", { action: "submitted", repository, pull_request: { number: 6, title: "p", state: "open" } })
    expect(s.closedAt).toBeUndefined()
    expect(s.mergedAt).toBeUndefined()
    expect(s.createdAt).toBeNull()
    const c = summarize("issue_comment", { action: "created", repository, issue: { number: 4, title: "p", state: "open", pull_request: { url: "x" } } })
    expect(c.mergedAt).toBeUndefined()
  })
  test("改名の後の example/new-name の webhook は、保存名 example/old-name の行として積む", () => {
    const renamed = { full_name: "example/new-name", owner: { login: "example" } }
    const s = summarize("pull_request", { action: "edited", repository: renamed, pull_request: { number: 7, title: "p", state: "open", html_url: "https://github.com/example/new-name/pull/7" } })
    expect(s).toMatchObject({ repo: "example/old-name", number: 7, url: "https://github.com/example/new-name/pull/7" })
    expect(summarize("issues", { action: "opened", repository: { full_name: "example/new-name2" }, issue: { number: 1, title: "t", state: "open" } }).repo).toBe("example/new-name2")
  })
  test("parseAllowed は小文字にそろえる", () => {
    expect(parseAllowed(" Example, acme ,").has("example")).toBe(true)
  })
})

describe("metaOf: item_meta に積む中身", () => {
  test("ラベルの名前、assignee の login、本文を取る", () => {
    expect(metaOf({ labels: [{ name: "wait" }, { name: "docs" }], assignees: [{ login: "example" }], body: "本文" })).toEqual({
      labels: ["wait", "docs"],
      assignees: ["example"],
      body: "本文",
    })
  })
  test("本文が null、assignees のキーが無いときは null と空の配列", () => {
    expect(metaOf({ labels: [], body: null })).toEqual({ labels: [], assignees: [], body: null })
  })
  test("labels のキーが無い payload は undefined（item_meta に触らない）", () => {
    expect(metaOf({ number: 1 })).toBeUndefined()
    expect(metaOf(undefined)).toBeUndefined()
  })
  test("PR は pull_request、issue は issue を読む", () => {
    expect(targetOf({ pull_request: { n: 1 }, issue: { n: 2 } })).toEqual({ n: 1 })
    expect(targetOf({ issue: { n: 2 } })).toEqual({ n: 2 })
  })
})

describe("transferred: 別の repo へ移した issue", () => {
  test("元の行は state を transferred にする（GitHub は open のまま送ってくる）", () => {
    const s = summarize("issues", transferred)
    expect(s.repo).toBe("example/obs-local")
    expect(s.number).toBe(2)
    expect(s.state).toBe("transferred")
  })
  test("移し先の repo と番号の行を、届いたままの状態で作る", () => {
    const t = transferTarget("issues", transferred)!
    expect(t.repo).toBe("example/obs-moved")
    expect(t.number).toBe(5)
    expect(t.summary.state).toBe("open")
    expect(t.summary.url).toBe("https://github.com/example/obs-moved/issues/5")
    expect(t.summary.itemUpdatedAt).toBe("2026-12-15T12:26:32Z")
    expect(t.meta).toEqual({ labels: ["wait"], assignees: ["example"], body: "移す前の本文" })
  })
  test("移し先が example/new-name なら保存名 example/old-name で積む", () => {
    const p = structuredClone(transferred)
    p.changes.new_repository.full_name = "example/new-name"
    expect(transferTarget("issues", p)!.repo).toBe("example/old-name")
  })
  test("transferred 以外と、changes の欠けた payload は undefined", () => {
    expect(transferTarget("issues", { ...transferred, action: "opened" })).toBeUndefined()
    expect(transferTarget("issues", { ...transferred, changes: {} })).toBeUndefined()
  })
})
