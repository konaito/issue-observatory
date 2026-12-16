ALTER TABLE `items` ADD `created_at` text;--> statement-breakpoint
ALTER TABLE `items` ADD `closed_at` text;--> statement-breakpoint
ALTER TABLE `items` ADD `merged_at` text;--> statement-breakpoint
CREATE INDEX `items_created_idx` ON `items` (`created_at`);--> statement-breakpoint
CREATE INDEX `items_closed_idx` ON `items` (`closed_at`);--> statement-breakpoint
-- 既存の items を events.payload から1回だけ埋める（以後は webhook が埋める）。
-- created_at は変わらないので、payload の残る最後の event から取る。closed_at と merged_at は、
-- items.updated_at と同じ item_updated_at を持つ event（いまの状態を書いた delivery）の payload から取る。
-- payload が null（900KB 超）の event しか無い item は null のまま残り、/stats は「不明」として数える。
UPDATE `items` SET
  `created_at` = (SELECT coalesce(json_extract(e.payload, '$.pull_request.created_at'), json_extract(e.payload, '$.issue.created_at'))
    FROM `events` e WHERE e.repo = `items`.`repo` AND e.number = `items`.`number` AND e.payload IS NOT NULL AND json_valid(e.payload)
    ORDER BY e.id DESC LIMIT 1),
  `closed_at` = (SELECT coalesce(json_extract(e.payload, '$.pull_request.closed_at'), json_extract(e.payload, '$.issue.closed_at'))
    FROM `events` e WHERE e.repo = `items`.`repo` AND e.number = `items`.`number` AND e.item_updated_at = `items`.`updated_at` AND e.payload IS NOT NULL AND json_valid(e.payload)
    ORDER BY e.id DESC LIMIT 1),
  `merged_at` = (SELECT coalesce(json_extract(e.payload, '$.pull_request.merged_at'), json_extract(e.payload, '$.issue.pull_request.merged_at'))
    FROM `events` e WHERE e.repo = `items`.`repo` AND e.number = `items`.`number` AND e.item_updated_at = `items`.`updated_at` AND e.payload IS NOT NULL AND json_valid(e.payload)
    ORDER BY e.id DESC LIMIT 1)
WHERE `created_at` IS NULL;
