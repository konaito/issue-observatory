// middleware/01.access.ts の判定のうち、純粋な関数（test/access.test.ts で確かめる）。

// サービストークンの Access JWT は email を持たず、common_name に client id が入る（2026-12-12、本番で確かめた）。
// list は ACCESS_API_CLIENT_IDS（カンマ区切り）。
export function isApiClient(commonName: unknown, list: string | undefined): boolean {
  if (typeof commonName !== "string" || !commonName) return false
  return (list ?? "")
    .split(",")
    .map((v) => v.trim())
    .includes(commonName)
}
