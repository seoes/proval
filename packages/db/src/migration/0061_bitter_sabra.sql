ALTER TABLE `git_provider_access` ADD `default_pr_review_on_trigger` integer;--> statement-breakpoint
ALTER TABLE `repository` ADD `pr_review_on_trigger` integer DEFAULT true NOT NULL;--> statement-breakpoint
UPDATE `git_provider_access` SET `default_pr_review_on_push` = 'off', `default_pr_review_on_trigger` = 0 WHERE `default_pr_review_enabled` = 0;--> statement-breakpoint
UPDATE `git_provider_access` SET `default_pr_review_on_trigger` = 1 WHERE `default_pr_review_enabled` = 1;--> statement-breakpoint
UPDATE `repository` SET `pr_review_on_push` = 'off', `pr_review_on_trigger` = 0 WHERE `pr_review_enabled` = 0;--> statement-breakpoint
ALTER TABLE `git_provider_access` DROP COLUMN `default_pr_review_enabled`;--> statement-breakpoint
ALTER TABLE `repository` DROP COLUMN `pr_review_enabled`;
