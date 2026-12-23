CREATE TABLE `payroll_posting_entries` (
	`entry_id` text PRIMARY KEY NOT NULL,
	`posting_id` text NOT NULL,
	`role` text NOT NULL,
	FOREIGN KEY (`entry_id`) REFERENCES `entries`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`posting_id`) REFERENCES `payroll_postings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `payroll_posting_entries_posting` ON `payroll_posting_entries` (`posting_id`);--> statement-breakpoint
CREATE TABLE `payroll_postings` (
	`id` text PRIMARY KEY NOT NULL,
	`payslip_id` text NOT NULL,
	`bank_entry_id` text NOT NULL,
	`bank_account_id` text NOT NULL,
	`original_category_id` text NOT NULL,
	`original_currency` text,
	`original_minor` integer,
	FOREIGN KEY (`payslip_id`) REFERENCES `payslips`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`bank_entry_id`) REFERENCES `entries`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`bank_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`original_category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_postings_payslip_id_unique` ON `payroll_postings` (`payslip_id`);--> statement-breakpoint
ALTER TABLE `accounts` ADD `kind` text DEFAULT 'bank' NOT NULL;