// 正本は events（受けた webhook を1件1行で追記し、消さない）。
// items は events から作る「いまの状態」の表で、受けるたびに上書きする。作り直すなら events から作れる。
// 時刻: received_at は Worker が受けた時刻（UTC の Unix ミリ秒）。updated_at、created_at、closed_at、merged_at は GitHub の issue・PR の値（ISO 8601、UTC、秒まで）。
import { index, integer, primaryKey, sqliteTable, text } from "void/schema-d1"

export const events = sqliteTable(
  "events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // X-GitHub-Delivery。再送で同じ値が来るので一意にして重複を積まない
    deliveryId: text("delivery_id").notNull().unique(),
    // X-GitHub-Event（issues、pull_request など）
    event: text("event").notNull(),
    action: text("action"),
    installationId: integer("installation_id"),
    // repository.owner か installation.account の login
    account: text("account"),
    repo: text("repo"),
    number: integer("number"),
    // issue か pr。issue・PR に結びつかないイベント（ping、installation）は null
    kind: text("kind"),
    title: text("title"),
    state: text("state"),
    actor: text("actor"),
    itemUpdatedAt: text("item_updated_at"),
    receivedAt: integer("received_at").notNull(),
    // 受けた本文そのもの。PAYLOAD_MAX_BYTES を超えたら null にして payload_bytes だけ残す
    payload: text("payload"),
    payloadBytes: integer("payload_bytes").notNull(),
  },
  (t) => [index("events_item_idx").on(t.repo, t.number, t.receivedAt), index("events_received_idx").on(t.receivedAt)],
)

export const items = sqliteTable(
  "items",
  {
    // "<owner>/<repo>#<number>"
    key: text("key").primaryKey(),
    repo: text("repo").notNull(),
    number: integer("number").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    // open、closed、merged、deleted
    state: text("state").notNull(),
    url: text("url"),
    author: text("author"),
    updatedAt: text("updated_at").notNull(),
    // 統計（/stats）に使う。payload から取れなかった行は null のまま
    createdAt: text("created_at"),
    // reopen されると null に戻る。merged の PR では merged_at と同じ時刻が入る
    closedAt: text("closed_at"),
    mergedAt: text("merged_at"),
    lastEvent: text("last_event").notNull(),
    lastAction: text("last_action"),
    lastReceivedAt: integer("last_received_at").notNull(),
  },
  (t) => [
    index("items_updated_idx").on(t.updatedAt),
    index("items_state_updated_idx").on(t.state, t.updatedAt),
    // /stats は「窓の中で作られた行」と「窓の中で閉じた行」を範囲で読む
    index("items_created_idx").on(t.createdAt),
    index("items_closed_idx").on(t.closedAt),
  ],
)

// 許可していないアカウントが App をインストールしたときの記録。中身は積まず、login と installation id だけ残す
export const foreignInstallations = sqliteTable("foreign_installations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  deliveryId: text("delivery_id").notNull().unique(),
  event: text("event").notNull(),
  action: text("action"),
  accountLogin: text("account_login"),
  installationId: integer("installation_id"),
  receivedAt: integer("received_at").notNull(),
})

// PR の本文が指す issue（src/server/links.ts の extractLinks で抜き出す）。PR の本文を持つ delivery を受けるたびに、
// その PR の行を全部消して入れ直す。本文の編集で参照が消えたら行も消える。PR の題と状態は持たず、読むときに items と join する。
// events から作り直せる（scripts/backfill-links.ts）。
export const links = sqliteTable(
  "links",
  {
    prRepo: text("pr_repo").notNull(),
    prNumber: integer("pr_number").notNull(),
    issueRepo: text("issue_repo").notNull(),
    issueNumber: integer("issue_number").notNull(),
    // closes、refs、mention。同じ issue を何度も書いた PR は強い方の1行（closes > refs > mention）
    kind: text("kind").notNull(),
    // この行を書いた delivery の PR の updated_at（GitHub の値、ISO 8601）
    prUpdatedAt: text("pr_updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.prRepo, t.prNumber, t.issueRepo, t.issueNumber] }), index("links_issue_idx").on(t.issueRepo, t.issueNumber)],
)

// items に無い issue・PR の中身（ラベル、assignee、本文）。/api/items が絞り込みと返す値に使う。
// items に列を足さず別の表にしたのは、既存の items の行を UPDATE せずに、backfill が INSERT だけで埋められるようにするため。
// webhook は items を書けた delivery で、payload に labels のキーがあるときに上書きする。
export const itemMeta = sqliteTable(
  "item_meta",
  {
    // items.key と同じ "<owner>/<repo>#<number>"
    key: text("key").primaryKey(),
    // ラベルの名前の JSON 配列（例 ["wait","docs"]）
    labels: text("labels").notNull(),
    // assignee の login の JSON 配列
    assignees: text("assignees").notNull(),
    // 本文。payload に本文が無ければ null
    body: text("body"),
    // この行を書いた元の GitHub の updated_at（ISO 8601）
    updatedAt: text("updated_at").notNull(),
  },
)

// yonabe ラベルを付けた delivery ごとに、Yonabe（POST /api/runs）へ頼んだ結果を1行で残す。
// 呼ぶ前に pending で書き、試すたびに attempts と理由を書き進める。Yonabe が POST の時点で断ったとき issue にはコメントが付かないので、
// 理由はこの表と /item の画面で見る。PR は pull_request の webhook の head.ref が branch と同じときに結ぶ。
export const yonabeRequests = sqliteTable(
  "yonabe_requests",
  {
    // X-GitHub-Delivery。Yonabe の Idempotency-Key にも使う
    deliveryId: text("delivery_id").primaryKey(),
    // items と同じ保存名（REPO_ALIASES の stored）。/item の画面がこの名前で引く
    repo: text("repo").notNull(),
    number: integer("number").notNull(),
    // Yonabe に送った名前（届いたままの repository.full_name）
    targetRepo: text("target_repo").notNull(),
    // ラベルを付けた人
    sender: text("sender"),
    // pending、accepted、active、rejected、limited、failed、unconfigured、skipped（src/server/yonabe.ts の Outcome）
    outcome: text("outcome").notNull(),
    httpStatus: integer("http_status"),
    attempts: integer("attempts").notNull(),
    reason: text("reason"),
    runId: text("run_id"),
    // Yonabe の run の状態（queued、starting、running、done、failed、cancelled）。画面を開いたときに読み直す
    runState: text("run_state"),
    branch: text("branch"),
    threadUrl: text("thread_url"),
    prNumber: integer("pr_number"),
    prUrl: text("pr_url"),
    // Worker の時刻（UTC の Unix ミリ秒）
    requestedAt: integer("requested_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("yonabe_requests_item_idx").on(t.repo, t.number, t.requestedAt), index("yonabe_requests_branch_idx").on(t.repo, t.branch)],
)
