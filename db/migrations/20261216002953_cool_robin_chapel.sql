CREATE TABLE `yonabe_requests` (
	`delivery_id` text PRIMARY KEY NOT NULL,
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`target_repo` text NOT NULL,
	`sender` text,
	`outcome` text NOT NULL,
	`http_status` integer,
	`attempts` integer NOT NULL,
	`reason` text,
	`run_id` text,
	`run_state` text,
	`branch` text,
	`thread_url` text,
	`pr_number` integer,
	`pr_url` text,
	`requested_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `yonabe_requests_item_idx` ON `yonabe_requests` (`repo`,`number`,`requested_at`);--> statement-breakpoint
CREATE INDEX `yonabe_requests_branch_idx` ON `yonabe_requests` (`repo`,`branch`);