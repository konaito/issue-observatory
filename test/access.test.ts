import { describe, expect, test } from "bun:test"
import { isApiClient } from "../src/server/access"

describe("isApiClient", () => {
  test("許可リストにある client id だけ通す", () => {
    expect(isApiClient("a.access", "a.access, b.access")).toBe(true)
    expect(isApiClient("b.access", "a.access, b.access")).toBe(true)
    expect(isApiClient("c.access", "a.access, b.access")).toBe(false)
  })
  test("common_name が無い、空、リストが無いときは通さない", () => {
    expect(isApiClient(undefined, "a.access")).toBe(false)
    expect(isApiClient("", "a.access,")).toBe(false)
    expect(isApiClient("a.access", undefined)).toBe(false)
    expect(isApiClient("a.access", "")).toBe(false)
  })
})
