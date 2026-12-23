CREATE TABLE `payslip_lines` (
	`payslip_id` text NOT NULL,
	`position` integer NOT NULL,
	`code` text NOT NULL,
	`amount_minor` integer NOT NULL,
	PRIMARY KEY(`payslip_id`, `position`),
	FOREIGN KEY (`payslip_id`) REFERENCES `payslips`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `payslips` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`entry_id` text,
	`fingerprint` text NOT NULL,
	`identity` text NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`pay_date` text NOT NULL,
	`currency` text DEFAULT 'DKK' NOT NULL,
	`net_minor` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`entry_id`) REFERENCES `entries`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "payslips_dkk" CHECK("payslips"."currency" = 'DKK'),
	CONSTRAINT "payslips_positive_net" CHECK("payslips"."net_minor" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payslips_entry_id_unique` ON `payslips` (`entry_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `payslips_owner_fingerprint` ON `payslips` (`user_id`,`fingerprint`);--> statement-breakpoint
CREATE INDEX `payslips_owner_pay_date` ON `payslips` (`user_id`,`pay_date`);--> statement-breakpoint
CREATE INDEX `payslips_owner_period` ON `payslips` (`user_id`,`period_start`,`period_end`);
