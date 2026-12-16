// D1 に SQL を流す。手元は `void db execute --json`、本番（--remote）は `cf d1 query`（void のログインが要らない）。
// どちらも [{ results, success, meta: { changes } }] の配列を返す。
import { readFileSync } from "node:fs"
import { join } from "node:path"

// 1回に流す SQL の上限。void db execute --remote --file は 100KB まで、D1 の1文も 100KB までなので、90KB で切る
export const CHUNK_BYTES = 90 * 1024

function remoteDatabaseId(): string {
  const lock = JSON.parse(readFileSync(join(import.meta.dir, "../../void.lock.json"), "utf8"))
  const id = lock?.resolved?.d1_databases?.[0]?.database_id
  if (typeof id !== "string" || !id) throw new Error("void.lock.json に d1 の database_id が無い")
  return id
}

function parseJson(text: string): any[] {
  const start = text.indexOf("[")
  if (start < 0) throw new Error(`JSON が無い: ${text.slice(0, 500)}`)
  return JSON.parse(text.slice(start))
}

export function d1(remote: boolean, sql: string): any[] {
  const cmd = remote ? ["cf", "d1", "query", remoteDatabaseId(), "--sql", sql] : ["bunx", "void", "db", "execute", "--json", sql]
  const p = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" })
  if (p.exitCode !== 0) throw new Error(`${cmd.slice(0, 3).join(" ")} が失敗した（${p.exitCode}）: ${p.stderr.toString().slice(0, 2000)}`)
  const res = parseJson(p.stdout.toString())
  const failed = res.filter((r) => !r.success)
  if (failed.length > 0) throw new Error(`SQL が失敗した: ${JSON.stringify(failed).slice(0, 1000)}`)
  return res
}

// 1文目の結果の行
export function select<T>(remote: boolean, sql: string): T[] {
  return d1(remote, sql)[0].results as T[]
}

// 文を CHUNK_BYTES 以下の束に分ける。1文で上限を超えるものがあれば、1件も流さないように投げる
export function chunk(stmts: string[]): string[][] {
  const chunks: string[][] = [[]]
  let size = 0
  for (const st of stmts) {
    const n = Buffer.byteLength(st) + 1
    if (n > CHUNK_BYTES) throw new Error(`1文が ${n} バイトで、上限 ${CHUNK_BYTES} を超える: ${st.slice(0, 200)}`)
    if (size + n > CHUNK_BYTES && chunks[chunks.length - 1].length > 0) {
      chunks.push([])
      size = 0
    }
    chunks[chunks.length - 1].push(st)
    size += n
  }
  return chunks.filter((c) => c.length > 0)
}

export const q = (s: string | null | undefined) => (s === null || s === undefined ? "NULL" : `'${s.replace(/'/g, "''")}'`)
