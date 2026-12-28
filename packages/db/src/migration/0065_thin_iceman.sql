ALTER TABLE `activity` ADD `approval_status` text;--> statement-breakpoint
ALTER TABLE `repository` ADD `pr_approval_enabled` integer DEFAULT false NOT NULL;