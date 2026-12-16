// 自分の GitHub App のインストール先を一覧する（App の JWT で GET /app/installations）。
// 使い方: GITHUB_APP_ID=... GITHUB_APP_PRIVATE_KEY_PATH=... bun scripts/list-installations.ts
import { appJwt, installations } from "./lib/github-app"

for (const i of await installations(await appJwt())) console.log([i.id, i.account.login, i.account.type, i.repository_selection, i.created_at].join("\t"))
