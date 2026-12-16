import { describe, expect, test } from "bun:test"
import { extractLinks as extract, linkRules, prBodyOf } from "../src/server/links"

const rules = linkRules({ REPO_ALIASES: "example/old-name=example/new-name", BARE_REF_REPOS: "example/new-name", IGNORED_REF_PREFIXES: "oldtracker" })
const extractLinks = (body: string | null, prRepo: string) => extract(body, prRepo, rules)

const OLD = "example/old-name"
const NEW = "example/new-name"
const ext = (body: string | null, prRepo = "example/x") => extractLinks(body, prRepo).map((l) => `${l.kind} ${l.issueRepo}#${l.issueNumber}`)

describe("extractLinks: 閉じる語と Refs", () => {
  test("Closes、Fixes、Resolves は closes", () => {
    expect(ext(`Closes ${OLD}#1`)).toEqual([`closes ${OLD}#1`])
    expect(ext(`Fixes ${OLD}#2`)).toEqual([`closes ${OLD}#2`])
    expect(ext(`resolved: ${OLD}#3`)).toEqual([`closes ${OLD}#3`])
    expect(ext(`fix ${OLD}#4`)).toEqual([`closes ${OLD}#4`])
  })
  test("Refs と Ref は refs", () => {
    expect(ext(`Refs ${OLD}#57`)).toEqual([`refs ${OLD}#57`])
    expect(ext(`ref ${OLD}#5`)).toEqual([`refs ${OLD}#5`])
  })
  test("issue の URL でも読む", () => {
    expect(ext(`Closes https://github.com/${OLD}/issues/12`)).toEqual([`closes ${OLD}#12`])
    expect(ext(`Refs https://github.com/${OLD}/issues/13`)).toEqual([`refs ${OLD}#13`])
  })
  test("owner と repo の大文字小文字は区別しない。返す名前は example/old-name にそろえる", () => {
    expect(ext("Closes Example/Old-Name#6")).toEqual([`closes ${OLD}#6`])
  })
  test("CRLF の本文と、1行に複数の参照", () => {
    expect(ext(`Closes ${OLD}#7, closes ${OLD}#8\r\n\r\n本文`)).toEqual([`closes ${OLD}#7`, `closes ${OLD}#8`])
  })
})

describe("extractLinks: 番号だけの行と言及", () => {
  test("行全体が番号だけの行は refs（箇条書きの記号も許す）", () => {
    expect(ext(`${OLD}#20\n\n本文`)).toEqual([`refs ${OLD}#20`])
    expect(ext(`- ${OLD}#21`)).toEqual([`refs ${OLD}#21`])
  })
  test("文の途中の番号は mention", () => {
    expect(ext(`前の段は ${OLD}#30 でやった`)).toEqual([`mention ${OLD}#30`])
    expect(ext(`詳しくは https://github.com/${OLD}/issues/31 を見る`)).toEqual([`mention ${OLD}#31`])
  })
  test("同じ issue が何度も出たら closes > refs > mention の1件にまとめる", () => {
    expect(ext(`${OLD}#40 の続き\nRefs ${OLD}#40\nCloses ${OLD}#40`)).toEqual([`closes ${OLD}#40`])
    expect(ext(`Refs ${OLD}#41\n${OLD}#41 の話`)).toEqual([`refs ${OLD}#41`])
  })
})

describe("extractLinks: repo の境界", () => {
  test("old-name の中の PR は #N を old-name の issue として読む", () => {
    expect(ext("Closes #50", OLD)).toEqual([`closes ${OLD}#50`])
    expect(ext("Refs #51", OLD)).toEqual([`refs ${OLD}#51`])
    expect(ext("#52", OLD)).toEqual([`refs ${OLD}#52`])
    expect(ext("前の #53 の続き", OLD)).toEqual([`mention ${OLD}#53`])
  })
  test("old-name の中でも oldtracker #N と PR #N は数えない。ほかの repo の owner/repo#N はその repo の issue", () => {
    expect(ext("oldtracker #60 から移した。PR #61 を見る。example/app#62 も", OLD)).toEqual(["mention example/app#62"])
  })
  test("別の repo の PR は、閉じる語と Refs の後の #N だけを同じ repo の issue として読む", () => {
    expect(ext("Closes #70\n#71\n前の #72")).toEqual(["closes example/x#70"])
    expect(ext("Refs #73。Fixes #74", "acme/reader")).toEqual(["refs acme/reader#73", "closes acme/reader#74"])
  })
  test("別の repo の PR の、ほかの repo の issue の参照も数える", () => {
    expect(ext("Closes example/app#3\nexample/Another#34\n見る https://github.com/octo-org/Tool/issues/245")).toEqual([
      "refs example/Another#34",
      "closes example/app#3",
      "mention octo-org/Tool#245",
    ])
  })
  test("名前の似た別の repo は old-name に数えず、その repo の issue として読む", () => {
    expect(ext("Closes example/old-name-x#80\nRefs acme/old-name#81\nexample/old-name.old#82")).toEqual([
      "refs acme/old-name#81",
      "closes example/old-name-x#80",
      "refs example/old-name.old#82",
    ])
    expect(ext(`Closes https://github.com/${OLD}-x/issues/83`)).toEqual([`closes ${OLD}-x#83`])
  })
  test("PR の URL（/pull/N）は issue ではない", () => {
    expect(ext(`Refs https://github.com/${OLD}/pull/90`)).toEqual([])
  })
  test("番号の後に文字が続くものは数えない", () => {
    expect(ext(`Closes ${OLD}#9x`)).toEqual([])
  })
})

describe("extractLinks: 改名後の名前 example/new-name", () => {
  test("example/new-name#N も old-name の issue として数え、保存名 example/old-name で返す", () => {
    expect(ext(`Closes ${NEW}#5`)).toEqual([`closes ${OLD}#5`])
    expect(ext(`Refs ${NEW}#58`)).toEqual([`refs ${OLD}#58`])
    expect(ext(`${NEW}#6`)).toEqual([`refs ${OLD}#6`])
    expect(ext(`前の ${NEW}#7 の続き`)).toEqual([`mention ${OLD}#7`])
    expect(ext(`Closes https://github.com/${NEW}/issues/8`)).toEqual([`closes ${OLD}#8`])
    expect(ext(`見る https://github.com/${NEW}/issues/9`)).toEqual([`mention ${OLD}#9`])
  })
  test("新旧の名前で同じ issue を書いたら1件にまとめる", () => {
    expect(ext(`Refs ${OLD}#10\nCloses ${NEW}#10`)).toEqual([`closes ${OLD}#10`])
  })
  test("example/new-name の中の PR は #N を old-name の issue として読む", () => {
    expect(ext("Closes #50", NEW)).toEqual([`closes ${OLD}#50`])
    expect(ext("#52", NEW)).toEqual([`refs ${OLD}#52`])
    expect(ext("前の #53 の続き", NEW)).toEqual([`mention ${OLD}#53`])
  })
  test("example/new-name の中でも oldtracker #N と PR #N は数えない", () => {
    expect(ext("oldtracker #60 から移した。PR #61 を見る。example/app#62 も", NEW)).toEqual(["mention example/app#62"])
  })
  test("名前の似た別の repo は old-name に数えない", () => {
    const got = ext("Closes example/new-name2#5\nRefs example/new-name-x#6\nacme/new-name#7\nexample/new-name.old#8\nCloses https://github.com/example/new-name2/issues/9")
    expect(got.filter((l) => l.includes(OLD))).toEqual([])
    expect(got).toEqual(["refs acme/new-name#7", "refs example/new-name-x#6", "refs example/new-name.old#8", "closes example/new-name2#5", "closes example/new-name2#9"])
  })
})

describe("extractLinks: 本文が無い", () => {
  test("null と空文字は参照なし", () => {
    expect(ext(null)).toEqual([])
    expect(ext("")).toEqual([])
  })
})

describe("prBodyOf: links を置き換えるかを決める本文", () => {
  test("pull_request の body を読む。null は空（参照を全部外す）", () => {
    expect(prBodyOf("pull_request", { pull_request: { body: `Closes ${OLD}#1` } })).toBe(`Closes ${OLD}#1`)
    expect(prBodyOf("pull_request", { pull_request: { body: null } })).toBe("")
  })
  test("本文の編集で参照が消えたら、置き換えた後の links は空になる", () => {
    const before = prBodyOf("pull_request", { action: "opened", pull_request: { body: `Closes ${OLD}#1` } })
    const after = prBodyOf("pull_request", { action: "edited", pull_request: { body: "書き直した" } })
    expect(extractLinks(before!, "example/x")).toHaveLength(1)
    expect(after).toBe("書き直した")
    expect(extractLinks(after!, "example/x")).toEqual([])
  })
  test("PR への issue_comment は issue.body（PR の本文）を読む", () => {
    expect(prBodyOf("issue_comment", { issue: { body: "x", pull_request: { url: "u" } } })).toBe("x")
  })
  test("body のキーが無い payload と issue は undefined（links に触らない）", () => {
    expect(prBodyOf("pull_request_review", { pull_request: { number: 1 } })).toBeUndefined()
    expect(prBodyOf("issues", { issue: { body: `Closes ${OLD}#1` } })).toBeUndefined()
    expect(prBodyOf("issue_comment", { issue: { body: "x" } })).toBeUndefined()
  })
})

describe("linkRules: 設定が無いときと、語を変えたとき", () => {
  const none = linkRules({})
  const read = (body: string, repo: string, r = none) => extract(body, repo, r).map((l) => `${l.kind} ${l.issueRepo}#${l.issueNumber}`)
  test("設定が無ければ、番号だけの行と文の途中の #N はどの repo でも数えない", () => {
    expect(read("Closes #1\n#2\n前の #3", NEW)).toEqual([`closes ${NEW}#1`])
    expect(read(`Refs ${OLD}#4\nRefs ${NEW}#4`, "example/x")).toEqual([`refs ${NEW}#4`, `refs ${OLD}#4`])
  })
  test("bareRefRepos は別名と大文字小文字を区別しない", () => {
    for (const repo of [OLD, NEW, "Example/New-Name"])
      expect(read("前の #3", repo, linkRules({ REPO_ALIASES: `${OLD}=${NEW}`, BARE_REF_REPOS: OLD }))).toEqual([`mention ${OLD}#3`])
  })
  test("ignoredPrefixes は複数書け、正規表現の記号と日本語もそのままの語として読む", () => {
    const r = linkRules({ BARE_REF_REPOS: NEW, IGNORED_REF_PREFIXES: "c++, 旧課題" })
    expect(read("C++ #1、旧課題：#2、旧課題 `#3`、ccc #4", NEW, r)).toEqual([`mention ${NEW}#4`])
  })
})
