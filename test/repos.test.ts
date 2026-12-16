import { describe, expect, test } from "bun:test"
import { repoNames } from "../src/server/repos"

const { displayRepo, storageRepo } = repoNames("example/old-name=example/new-name")

describe("old-name の改名（example/new-name）", () => {
  test("新旧どちらの名前も、保存名 example/old-name に寄せる", () => {
    expect(storageRepo("example/new-name")).toBe("example/old-name")
    expect(storageRepo("Example/New-Name")).toBe("example/old-name")
    expect(storageRepo("example/old-name")).toBe("example/old-name")
  })
  test("返す名前は example/new-name にそろえる", () => {
    expect(displayRepo("example/old-name")).toBe("example/new-name")
    expect(displayRepo("example/new-name")).toBe("example/new-name")
  })
  test("ほかの repo と、名前の似た repo はそのまま", () => {
    for (const r of ["example/new-name2", "example/new-name-x", "acme/new-name", "example/app"]) {
      expect(storageRepo(r)).toBe(r)
      expect(displayRepo(r)).toBe(r)
    }
  })
})

describe("repoNames", () => {
  test("設定が無ければ、どの名前もそのまま", () => {
    for (const list of [undefined, ""]) expect(repoNames(list).storageRepo("example/new-name")).toBe("example/new-name")
  })
  test("複数の別名を持てる", () => {
    const n = repoNames("example/a=example/b, acme/c=example/d")
    expect([n.storageRepo("example/b"), n.storageRepo("EXAMPLE/D"), n.displayRepo("acme/c")]).toEqual(["example/a", "acme/c", "example/d"])
  })
  test("形の違う値は、黙って無視せずに止める", () => {
    for (const bad of ["example/a", "example/a=", "a=b=c"]) expect(() => repoNames(bad)).toThrow("REPO_ALIASES")
  })
})
