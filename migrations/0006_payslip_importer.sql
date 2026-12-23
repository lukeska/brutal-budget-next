ALTER TABLE `payslips` ADD `imported_by` text REFERENCES users(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `payslips_importer_pay_date` ON `payslips` (`imported_by`,`pay_date`);--> statement-breakpoint
CREATE INDEX `payslips_file_fingerprint` ON `payslips` (`fingerprint`);
