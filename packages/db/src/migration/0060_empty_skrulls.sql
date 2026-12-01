ALTER TABLE `activity` ADD `start_sha` text;--> statement-breakpoint
ALTER TABLE `model_provider` ADD `review_unit_cap` integer;--> statement-breakpoint
ALTER TABLE `repository` ADD `pr_triage_enabled` integer DEFAULT false NOT NULL;