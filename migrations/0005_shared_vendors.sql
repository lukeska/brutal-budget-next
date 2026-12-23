CREATE TABLE `vendors` (
	`name_key` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`last_used_at` text NOT NULL
);
--> statement-breakpoint
WITH names AS (
  SELECT trim(vendor) AS name, updated_at AS last_used_at FROM entries WHERE kind = 'expense' AND vendor IS NOT NULL
  UNION ALL
  SELECT trim(merchant), created_at FROM receipts
), keyed AS (
  SELECT lower(replace(replace(replace(name, 'Æ', 'æ'), 'Ø', 'ø'), 'Å', 'å')) AS name_key, name, last_used_at
  FROM names WHERE name <> ''
), ranked AS (
  SELECT *, row_number() OVER (PARTITION BY name_key ORDER BY last_used_at DESC, name) AS position
  FROM keyed
)
INSERT INTO vendors (name_key, name, last_used_at)
SELECT name_key, name, last_used_at FROM ranked WHERE position = 1;
