CREATE TABLE `voice_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`recorded_at` integer NOT NULL,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`audio_key` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer DEFAULT 0 NOT NULL,
	`error` text,
	`transcript` text,
	`language` text,
	`title` text,
	`summary` text,
	`tags` text DEFAULT '[]' NOT NULL,
	`processed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `voice_notes_recorded` ON `voice_notes` (`recorded_at`);--> statement-breakpoint
CREATE INDEX `voice_notes_status` ON `voice_notes` (`status`,`next_attempt_at`);