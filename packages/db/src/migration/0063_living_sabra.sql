ALTER TABLE `git_provider_access` ADD `default_pr_review_on_reviewer` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `repository` ADD `pr_review_on_reviewer` integer;
--> statement-breakpoint
UPDATE `repository` SET `pr_review_on_reviewer` = 0 WHERE `provider` IN ('gitlab', 'forgejo');