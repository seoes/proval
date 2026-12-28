CREATE TABLE `knowledge_note` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` integer NOT NULL,
	`path` text NOT NULL,
	`title` text NOT NULL,
	`content` text NOT NULL,
	`content_hash` text NOT NULL,
	`link_list` text DEFAULT '[]' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `knowledge_source`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_note_source_path_uidx` ON `knowledge_note` (`source_id`,`path`);--> statement-breakpoint
CREATE TABLE `knowledge_source` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`source_type` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`is_global_default` integer DEFAULT true NOT NULL,
	`enabled_for_pr_review` integer DEFAULT true NOT NULL,
	`enabled_for_issue_open` integer DEFAULT false NOT NULL,
	`enabled_for_reply` integer DEFAULT false NOT NULL,
	`provider` text,
	`git_provider_access_id` integer,
	`github_installation_id` integer,
	`external_repository_id` integer,
	`repository_path` text,
	`branch` text DEFAULT 'main' NOT NULL,
	`local_path` text,
	`include_path_list` text DEFAULT '["."]' NOT NULL,
	`exclude_path_list` text DEFAULT '[".git",".obsidian","node_modules","img"]' NOT NULL,
	`extension_list` text DEFAULT '[".md"]' NOT NULL,
	`max_note_character_count` integer DEFAULT 12000 NOT NULL,
	`max_search_result_count` integer DEFAULT 8 NOT NULL,
	`sync_interval_minute` integer DEFAULT 30 NOT NULL,
	`last_synced_at` integer,
	`last_sync_sha` text,
	`last_sync_status` text DEFAULT 'idle' NOT NULL,
	`last_sync_error` text,
	`note_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`git_provider_access_id`) REFERENCES `git_provider_access`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`github_installation_id`) REFERENCES `github_installation`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_source_name_unique` ON `knowledge_source` (`name`);--> statement-breakpoint
CREATE TABLE `repository_knowledge_source` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`repository_id` integer NOT NULL,
	`source_id` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`repository_id`) REFERENCES `repository`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `knowledge_source`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `repository_knowledge_source_uidx` ON `repository_knowledge_source` (`repository_id`,`source_id`);--> statement-breakpoint
ALTER TABLE `git_provider_access` ADD `default_knowledge_enabled` integer;--> statement-breakpoint
ALTER TABLE `instance_setting` ADD `default_language` text;--> statement-breakpoint
ALTER TABLE `repository` ADD `knowledge_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `repository` ADD `knowledge_selection_mode` text DEFAULT 'global_default' NOT NULL;--> statement-breakpoint
ALTER TABLE `repository` ADD `knowledge_max_search_result_count` integer;--> statement-breakpoint
ALTER TABLE `repository` ADD `knowledge_max_note_character_count` integer;