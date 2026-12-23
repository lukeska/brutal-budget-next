ALTER TABLE `entries` ADD `vendor` text;
--> statement-breakpoint
UPDATE entries
SET vendor = (SELECT NULLIF(TRIM(receipts.merchant), '') FROM receipts WHERE receipts.id = entries.receipt_id)
WHERE kind = 'expense' AND receipt_id IS NOT NULL;
