PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_user` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`password_hash` text,
	`role` text DEFAULT 'user' NOT NULL,
	`oidc_issuer` text,
	`oidc_subject` text,
	`last_active_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_user`("id", "email", "password_hash", "role", "oidc_issuer", "oidc_subject", "last_active_at", "created_at", "updated_at") SELECT "id", "email", "password_hash", "role", NULL, NULL, "last_active_at", "created_at", "updated_at" FROM `user`;--> statement-breakpoint
DROP TABLE `user`;--> statement-breakpoint
ALTER TABLE `__new_user` RENAME TO `user`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_oidc_identity_idx` ON `user` (`oidc_issuer`,`oidc_subject`);--> statement-breakpoint
ALTER TABLE `instance_setting` ADD `oidc_issuer` text;--> statement-breakpoint
ALTER TABLE `instance_setting` ADD `oidc_client_id` text;--> statement-breakpoint
ALTER TABLE `instance_setting` ADD `oidc_client_secret` text;--> statement-breakpoint
ALTER TABLE `instance_setting` ADD `oidc_scopes` text DEFAULT 'openid email profile' NOT NULL;--> statement-breakpoint
ALTER TABLE `instance_setting` ADD `sso_required` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `instance_setting` ADD `sso_registration_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `instance_setting` ADD `recovery_key_hash` text;
