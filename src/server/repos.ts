// 改名した repo を同じ repo として扱う。GitHub は改名の後、webhook も PR の本文も新しい名前で送ってくるが、D1 には古い名前の行が積んである。
// D1 の行を書き換えると、改名と同じ時刻に行と Worker の版をそろえる必要が出るので、行はそのままにし、受けた名前と引く名前を stored に寄せる。

export type RepoNames = {
  /** D1 に書く・D1 から引くときの名前 */
  storageRepo: (repo: string) => string
  /** 画面と API で返す名前 */
  displayRepo: (repo: string) => string
}

export function splitList(list: string | undefined): string[] {
  return (list ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
}

/** aliases は REPO_ALIASES（"<stored>=<shown>" のカンマ区切り） */
export function repoNames(aliases: string | undefined): RepoNames {
  const byName = new Map<string, { stored: string; shown: string }>()
  for (const entry of splitList(aliases)) {
    const [stored, shown, ...rest] = entry.split("=")
    if (!stored || !shown || rest.length > 0) throw new Error(`REPO_ALIASES must be <stored>=<shown>: ${entry}`)
    for (const name of [stored, shown]) byName.set(name.toLowerCase(), { stored, shown })
  }
  return {
    storageRepo: (repo) => byName.get(repo.toLowerCase())?.stored ?? repo,
    displayRepo: (repo) => byName.get(repo.toLowerCase())?.shown ?? repo,
  }
}
