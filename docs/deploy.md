# Deploying Brutal Budget

The README covers the normal path. This page explains what the deployment is made of and how to check it.

## What gets created

| Cloudflare product | Name | Purpose |
|---|---|---|
| Worker | `brutal-budget` | Serves the app and the `/api` routes |
| D1 database | `brutal-budget` | All household data |
| Cron triggers | `0 16 * * *`, `0 22 * * *` (UTC) | Fetch ECB exchange rates after publication, with a retry |
| Rate limiter | `AUTH_RATE_LIMITER` | Limits login and setup attempts per IP before touching the database |
| Rate limiter | `RECEIPT_SCAN_RATE_LIMITER` | Limits AI receipt scans to five per minute per partner |
| Workers AI | `AI` | Extracts receipt details with Clairic and suggests expense categories with Qwen |
| Secrets | `AUTH_SECRET`, `SETUP_TOKEN` | Login protection and first-run ownership proof (32+ characters each) |

Manage the cron triggers in `wrangler.jsonc` only; edits made in the dashboard are overwritten by the next deploy.

## Build and deploy commands

- Build: `npm run build` (Vite builds the app and the Worker into `dist/`).
- Deploy: `npm run deploy` (applies D1 migrations to the `DB` binding remotely, then runs `wrangler deploy`).

The Deploy to Cloudflare button pre-fills both commands from `package.json`.

## Checking a deployment

1. Open `https://<your-worker>.workers.dev/api/health`. It should answer `{"ok":true}`.
2. Open the root URL. A new deployment shows the setup screen; if the secrets are missing or too short, it explains how to fix them.
3. After setup, trigger the rate fetch once instead of waiting for the cron: in the dashboard, open the Worker → **Settings → Triggers → Cron Triggers** and use **Trigger**. Or just wait for 16:00 UTC.
4. Watch CPU time while you use the app: `npx wrangler tail --format=pretty`. On the free plan each request has 10 ms of CPU; login is designed to use about 1 ms, because the slow password hashing happens on your device.

## Custom domain

Add one in the dashboard under the Worker → **Settings → Domains & Routes**. Installed home-screen apps are tied to the address you installed them from, so install again after switching.

## Receipt-import rollout

Receipt import is enabled in the production Worker for development testing. The deploy command applies the receipt migration before publishing the Worker. Set `RECEIPTS_ENABLED` to `"false"` on deployments where receipt import should be hidden.

Add a `GROQ_API_KEY` **runtime Worker secret** to use Groq Qwen 3.8 27B for receipt photos. Groq receives the photo for extraction and the merchant, item labels, and active expense category names for a separate text-only categorization call to GPT-OSS 20B. Workers AI provides a fallback for category suggestions, and extracted items remain available for manual review if both calls fail. PDFs and photos scanned without the secret use Clairic for extraction and Workers AI for category suggestions.

1. Scan the same set of redacted supermarket receipts with the default Clairic model and with `RECEIPT_SCAN_MODEL` set to `"clairic-flash"`. Compare the printed total and all item amounts against the receipts. Include long receipts, weighted products, decimal commas, and item and basket discounts. Switch to Flash only if it matches Clairic on the sample.
2. Check the phone camera and PDF picker. Confirm that edits and discounts balance before an import saves. Save a €42.80 example split into €34.10 for food and €8.70 for cleaning and check the account balance, both expense rows, and their shared receipt link. Upload the same file again and verify the account balance stays the same.
3. Check Workers Logs for scan time, inference errors, token counts, and rate-limit events. Check the Workers AI dashboard for actual usage. Receipt files, extracted text, and model payloads are excluded from application logs.
