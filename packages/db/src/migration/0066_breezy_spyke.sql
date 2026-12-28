CREATE TABLE `knowledge_chunk` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`note_id` integer NOT NULL,
	`source_id` integer NOT NULL,
	`chunk_index` integer NOT NULL,
	`heading_path` text DEFAULT '' NOT NULL,
	`content` text NOT NULL,
	`content_hash` text NOT NULL,
	`embedding` blob,
	`embedding_model` text,
	`embedding_dimension` integer,
	`embedding_config_hash` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`note_id`) REFERENCES `knowledge_note`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `knowledge_source`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_chunk_note_index_uidx` ON `knowledge_chunk` (`note_id`,`chunk_index`);--> statement-breakpoint
CREATE INDEX `knowledge_chunk_source_id_idx` ON `knowledge_chunk` (`source_id`);--> statement-breakpoint
CREATE TABLE `knowledge_engine` (
	`id` integer PRIMARY KEY NOT NULL,
	`mode` text DEFAULT 'fts' NOT NULL,
	`connection_type` text DEFAULT 'model_provider' NOT NULL,
	`model_provider_id` integer,
	`custom_base_url` text,
	`custom_api_key` text,
	`embedding_model` text,
	`embedding_dimension` integer,
	`indexed_model` text,
	`indexed_dimension` integer,
	`indexed_config_hash` text,
	`timeout_second` integer DEFAULT 30 NOT NULL,
	`batch_size` integer DEFAULT 32 NOT NULL,
	`reindex_status` text DEFAULT 'idle' NOT NULL,
	`reindex_error` text,
	`last_reindexed_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`model_provider_id`) REFERENCES `model_provider`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `knowledge_source` ADD `external_rag_url` text;--> statement-breakpoint
ALTER TABLE `knowledge_source` ADD `external_rag_auth_type` text;--> statement-breakpoint
ALTER TABLE `knowledge_source` ADD `external_rag_auth_header_name` text;--> statement-breakpoint
ALTER TABLE `knowledge_source` ADD `external_rag_auth_secret` text;--> statement-breakpoint
ALTER TABLE `knowledge_source` ADD `external_rag_timeout_second` integer DEFAULT 15;--> statement-breakpoint
ALTER TABLE `knowledge_source` ADD `external_rag_extra_header_json` text;