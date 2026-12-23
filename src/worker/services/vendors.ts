/** SQLite's lower() folds ASCII. Handle the Danish letters in vendor names as well. */
function nameKey(column: string) {
  return `lower(replace(replace(replace(trim(${column}), 'Æ', 'æ'), 'Ø', 'ø'), 'Å', 'å'))`;
}

const onReuse = `ON CONFLICT(name_key) DO UPDATE SET last_used_at = max(vendors.last_used_at, excluded.last_used_at)`;

export function rememberExpenseVendor(db: D1Database, entryId: string, version: number, vendor: string) {
  return db
    .prepare(`INSERT INTO vendors (name_key, name, last_used_at)
    SELECT ${nameKey("vendor")}, vendor, updated_at FROM entries
    WHERE id = ?1 AND version = ?2 AND vendor = ?3 AND kind = 'expense'
    ${onReuse}`)
    .bind(entryId, version, vendor);
}

export function rememberReceiptVendor(db: D1Database, vendor: string, now: string) {
  return db
    .prepare(`INSERT INTO vendors (name_key, name, last_used_at)
    VALUES (${nameKey("?1")}, ?1, ?2) ${onReuse}`)
    .bind(vendor, now);
}

export async function searchVendors(db: D1Database, search: string) {
  const { results } = await db
    .prepare(`SELECT name FROM vendors
    WHERE ?1 = '' OR instr(name_key, ${nameKey("?1")}) > 0
    ORDER BY CASE WHEN instr(name_key, ${nameKey("?1")}) = 1 THEN 0 ELSE 1 END,
      last_used_at DESC, name_key
    LIMIT 12`)
    .bind(search)
    .all<{ name: string }>();
  return results.map(({ name }) => name);
}
