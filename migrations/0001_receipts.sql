CREATE TABLE `receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`file_digest` text NOT NULL,
	`merchant` text NOT NULL,
	`date` text NOT NULL,
	`currency` text NOT NULL,
	`total_minor` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `receipts_file_digest_unique` ON `receipts` (`file_digest`);--> statement-breakpoint
ALTER TABLE `entries` ADD `receipt_id` text REFERENCES receipts(id);--> statement-breakpoint
CREATE INDEX `entries_receipt_idx` ON `entries` (`receipt_id`);