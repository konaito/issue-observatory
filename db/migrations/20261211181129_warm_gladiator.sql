CREATE TABLE `links` (
	`pr_repo` text NOT NULL,
	`pr_number` integer NOT NULL,
	`issue_repo` text NOT NULL,
	`issue_number` integer NOT NULL,
	`kind` text NOT NULL,
	`pr_updated_at` text NOT NULL,
	PRIMARY KEY(`pr_repo`, `pr_number`, `issue_repo`, `issue_number`)
);
--> statement-breakpoint
CREATE INDEX `links_issue_idx` ON `links` (`issue_repo`,`issue_number`);-- links は SQL では埋めない（SQLite に正規表現が無い）。表を作る前に受けた分は scripts/backfill-links.ts で events.payload から1回だけ埋める。
