CREATE TABLE `item_meta` (
	`key` text PRIMARY KEY NOT NULL,
	`labels` text NOT NULL,
	`assignees` text NOT NULL,
	`body` text,
	`updated_at` text NOT NULL
);
