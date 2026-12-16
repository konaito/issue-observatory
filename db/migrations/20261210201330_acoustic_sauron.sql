CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`delivery_id` text NOT NULL,
	`event` text NOT NULL,
	`action` text,
	`installation_id` integer,
	`account` text,
	`repo` text,
	`number` integer,
	`kind` text,
	`title` text,
	`state` text,
	`actor` text,
	`item_updated_at` text,
	`received_at` integer NOT NULL,
	`payload` text,
	`payload_bytes` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `events_delivery_id_unique` ON `events` (`delivery_id`);--> statement-breakpoint
CREATE INDEX `events_item_idx` ON `events` (`repo`,`number`,`received_at`);--> statement-breakpoint
CREATE INDEX `events_received_idx` ON `events` (`received_at`);--> statement-breakpoint
CREATE TABLE `foreign_installations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`delivery_id` text NOT NULL,
	`event` text NOT NULL,
	`action` text,
	`account_login` text,
	`installation_id` integer,
	`received_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `foreign_installations_delivery_id_unique` ON `foreign_installations` (`delivery_id`);--> statement-breakpoint
CREATE TABLE `items` (
	`key` text PRIMARY KEY NOT NULL,
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`state` text NOT NULL,
	`url` text,
	`author` text,
	`updated_at` text NOT NULL,
	`last_event` text NOT NULL,
	`last_action` text,
	`last_received_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `items_updated_idx` ON `items` (`updated_at`);