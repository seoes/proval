ALTER TABLE `activity` ADD `retry_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `activity` ADD `retry_at` integer;--> statement-breakpoint
ALTER TABLE `git_provider_access` ADD `default_auto_retry` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `git_provider_access` ADD `default_max_retries` integer DEFAULT 1 NOT NULL CONSTRAINT access_max_retries CHECK (default_max_retries IN (1, 2, 3));--> statement-breakpoint
ALTER TABLE `repository` ADD `auto_retry` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `repository` ADD `max_retries` integer DEFAULT 1 NOT NULL CONSTRAINT repository_max_retries CHECK (max_retries IN (1, 2, 3));
