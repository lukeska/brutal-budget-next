---
title: Import Danish Danløn payslips
type: feat
date: 2026-12-23
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Import Danish Danløn payslips

## Goal Capsule

Let someone import a Danish payslip, reconcile the take-home amount to their bank deposit, and track gross pay, taxes withheld, and pension contributions over time. Use the existing Import and Statistics pages and release once the import, duplicate handling, and reporting work together on desktop and mobile.

---

## Product Contract

### Summary

Add a **Payslip** mode to Import. The user selects a Danløn PDF, reviews a breakdown, and links an existing deposit or creates a Salary income entry. Statistics gets a Payroll view for the saved breakdowns.

### Problem Frame

A bank deposit captures take-home pay. It does not show how much was withheld for taxes or contributed to pension. Recording every payroll line in the household ledger would overstate income and spending.

### Requirements

- R1. Read one text-based Danløn PDF at a time in the browser. Show the pay period, payment date, net pay, and editable payroll lines. Call out unsupported documents, unclassified rows with a cash amount, and mismatches before saving.
- R2. Provide fixed payroll reporting groups for Gross pay, Taxes, Pension, and Other deductions. Taxes includes **A-skat** and **AM-bidrag**. Pension shows employee pension, employee ATP, and employer contributions separately. Show missing employer contributions as unavailable.
- R3. Reconcile cash earnings and deductions to the printed net amount in DKK øre. Taxes, pension, and other deductions retain their reporting groups even when they reduce take-home pay. Employer-only contributions and non-cash benefits have zero cash effect. Printed tax bases, holiday balances, and period or year-to-date summaries never add to payroll totals.
- R4. On confirmation, link an eligible existing income entry or create one DKK income entry under Salary, dated on the payment date. A link preserves the existing transaction. Retrying or reimporting an already-saved document must never create a second deposit.
- R5. On Statistics, show the signed-in user's imported payroll totals for the selected year in DKK, with a monthly breakdown and drill-down to saved slips. Group payroll by payment date and display the pay period in each slip's detail. Label tax totals as **Taxes withheld**.
- R6. Keep the source PDF, filename, raw extracted text, and personal identifiers on the device. After the user reviews the extraction, send only the date and net amount needed to find deposits. On save, send the confirmed payroll fields, selected ledger references, and a document fingerprint. A partner can see the shared ledger entry through the app's normal views. The payroll record and breakdown are visible only to the importing user.
- R7. Let the owner remove an incorrect payroll record with a confirmation that explains its effect. Removal leaves the bank entry in place. If a bank entry is deleted independently, keep the slip and let the owner link a replacement deposit.

### Acceptance Examples

- AE1. A synthetic PDF with 50,000 DKK gross pay, 5,000 DKK employee pension, 99 DKK employee ATP, 3,592 DKK AM-bidrag, 9,865 DKK A-skat, and 350 DKK lunch deduction reconciles to 31,094 DKK net pay. Statistics shows 13,457 DKK withheld and 5,099 DKK in employee contributions. The budget counts one 31,094 DKK income entry.
- AE2. Importing the same PDF again returns the existing slip. Re-exporting the same payroll figures in a different PDF prompts the user to review a possible duplicate. Two concurrent submissions of the same PDF create one payroll record and one deposit.
- AE3. A December pay period paid in January appears in January and in the new payment year's payroll total. Any printed year-to-date amounts stay outside the report.

### Scope Boundaries

The first release targets the Danløn layout represented by the supplied sample, positive DKK net payments, and DKK receiving accounts. Additional providers, OCR for image-only documents, cross-currency deposit matching, and payroll corrections with zero or negative net pay are follow-up candidates. The importer records withholding and contributions shown on payslips. Tax calculation and pension balance tracking are outside this feature.

When importing bank CSVs and payslips for the same period, import the bank CSV first so Payslip Import can find and link the existing deposit. The bank CSV importer checks CSV fingerprints, so a later CSV import can reintroduce a deposit that was created through Payslip Import.

---

## Planning Contract

### Assumptions

- Use a private payroll view because a shared ledger already exposes net deposits while gross pay and deductions carry more personal detail. Each user imports their own slips.
- Use the payment date for monthly and annual reports so payroll aligns with the deposit. Keep the pay period for review and matching.
- A user with no usable Salary category can explicitly choose an active income category before creating a deposit. Offer to link eligible existing income before creating one.

### Key Technical Decisions

- KTD1. Ship a lazy-loaded `pdfjs-dist` worker with the app and read positioned text from local file bytes. Reconstruct Danløn rows by position and table headings, classify the two amount columns independently, and end extraction at the end of the current-pay table. Bundle parser assets locally. [PDF.js distribution](https://github.com/mozilla/pdf.js) · [Text extraction example](https://github.com/mozilla/pdf.js/blob/master/examples/node/getinfo.mjs)
- KTD2. Add `payslips` and `payslip_lines` through an additive D1 migration. Store the owner, period bounds, payment date, currency, net amount, exact-file fingerprint, normalized payroll identity, and nullable unique entry reference on the slip. Store ordered lines with a fixed reporting code, an integer amount in øre, and a signed cash effect determined by the approved code and direction. Keep `A-skat`, `AM-bidrag`, employee pension, employee ATP, employer pension, employer ATP, and other deductions as distinct payroll codes. Omit additional pension values when the PDF omits them. Derive subtotals from lines and leave budget categories and existing aggregates outside this schema change.
- KTD3. Reuse shared entry validation and FX initialization. Commit the slip, its lines, and the optional new Salary entry in one D1 batch. Make inserting the owner-scoped fingerprint fail on uniqueness conflicts and resolve a retry to the saved slip. Require an atomic guard on a link's eligibility at write time. A zero-row conditional statement alone does not abort a D1 batch. [Cloudflare D1 batch semantics](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)
- KTD4. Match candidate deposits on income type, importing user, active DKK account, and exact DKK amount. Suggest dates within seven days of payment and show the actual date and category before confirmation. Require an unlinked, current-version entry on save. Reject ledger edits that would break user, income type, or amount/currency eligibility until the owner unlinks it. Permit ordinary metadata edits. Deleting a linked deposit, including through CSV undo, clears the reference via `ON DELETE SET NULL`.
- KTD5. An exact document retry is idempotent. A differently encoded PDF with the same period, payment date, and normalized line amounts surfaces an existing slip before posting. A different slip for the same period shows a possible match and can be saved through explicit confirmation, to support supplemental payments.
- KTD6. Use the existing session and JSON write guards. Scope all payroll reads, updates, deletion, and duplicate lookups to the authenticated owner. Use structured allowlisted payloads without raw descriptions or document metadata and keep the preview in memory. Bind payroll query keys to the signed-in user and clear preview and cached payroll data on session change. Apply existing API no-store behavior and exclude payroll data from persisted caches and offline write queues. D1 exports contain the normalized payroll records.

### High-Level Technical Design

```mermaid
flowchart LR
  PDF[Local PDF] --> Parse[Browser text extraction]
  Parse --> Review[Editable review and reconciliation]
  Review --> Confirm[Owner-scoped save]
  Confirm --> Batch[D1 write batch]
  Batch --> Payroll[Payroll record and lines]
  Batch --> Deposit[Existing link or new Salary deposit]
  Payroll --> Stats[Private Statistics view]
  Deposit --> Ledger[Shared budget and balances]
```

| Record | Lifetime |
| --- | --- |
| Local PDF and preview | In memory until save, cancel, or navigation away |
| Payroll record | Owner-scoped until removed |
| Bank entry | Independent shared-ledger record |
| Link | Optional after creation. Clears if the bank entry is deleted or the owner unlinks it |

---

## Implementation Units

### U1. Extract and reconcile the Danløn layout

**Goal** — Produce a typed preview from a supported document. Covers R1–R3 and R6. No dependencies.

**Files** — `package.json`, `package-lock.json`, `src/client/features/import/payslip-pdf.ts`, `src/shared/schemas/payslip.ts`, `tests/client/payslip-parse.test.ts`, `tests/shared/payslip.test.ts`.

**Approach** — Reuse the client-side parsing pattern in `src/client/features/import/parse.ts` and the shared validation pattern in `src/shared/schemas/receipt.ts`. Parse `Lønperiode`, `Dispositionsdag`, `Udbetalt`, `Trukket`, and `Til udbetaling`. Read Danish decimal and grouping separators directly into øre. Treat `Grundlag` and `Sats` as context. Recognize `Frokostordning` as an other deduction. Require review of any other row that carries a cash amount and lacks an agreed code. Report image-only, locked, invalid, and unsupported PDFs with a clear error. Reuse the same reconciliation rules in the API.

**Test scenarios**

- Covers AE1. A synthetic Danløn PDF yields the expected lines and exact reconciliation with no employer contribution values.
- A fixture with footer YTD repetitions, tax bases, and a zero-cash employer contribution row counts each payroll amount once and excludes non-cash values from take-home pay.
- A synthetic PDF with Danish amount formatting and a cash row the importer cannot classify presents an actionable review issue. An intentionally unbalanced preview remains unsavable until corrected.
- A textless or unsupported PDF stops at preview with no write. Identifying text and the filename never appear in the normalized result.

### U2. Persist payroll records and link deposits atomically

**Goal** — Expose authenticated save, list, detail, deposit candidate, relink, unlink, and removal operations. Covers R2–R4 and R6–R7. Depends on U1's shared contract.

**Files** — `src/worker/db/schema.ts`, the next migration and its `migrations/meta/` snapshot, `src/worker/app.ts`, `src/worker/routes/payslips.ts`, `src/worker/services/payslips.ts`, `src/worker/services/entries.ts`, `tests/worker/payslips.test.ts`, `tests/worker/schema.test.ts`, `tests/worker/entries.test.ts`, `tests/worker/import.test.ts`.

**Approach** — Follow the validation and batch patterns in `src/worker/routes/receipts.ts` and the existing creation service. Support both use of a matched deposit and atomic creation of a new deposit through the existing ledger rules. Bind exact-file and possible-duplicate checks to the session owner. Enforce link, version, and amount checks at write time and return a conflict when the entry changed since preview. Fold payroll totals by code through an owner-scoped payment-year read.

**Test scenarios**

- Covers AE2. Save, retry, and concurrent replay create one payroll record, one line set, and one deposit. An injected batch failure leaves none of them behind.
- Link an eligible deposit without changing its category or the account balance. Reject another user's entry, a non-income entry, a mismatched currency or amount, and a stale or already linked entry.
- An unauthenticated request is rejected. A signed-in partner cannot retrieve, remove, or duplicate-check someone else's payroll record.
- Deleting a slip keeps the deposit. Deleting an entry or undoing its CSV batch leaves its slip unlinked and eligible to link to a replacement. An invalidating entry edit returns a conflict while a label edit succeeds.
- Apply the additive migration to a database with existing entries and receipt rows. Existing data remains usable and linked payroll records survive export and restore.

### U3. Add the import review and saved-slip views

**Goal** — Ship the file-to-confirmation flow on mobile and desktop. Covers R1, R3–R4, and R6–R7. Depends on U1 and U2.

**Files** — `src/client/routes/import.tsx`, `src/client/features/import/PayslipImport.tsx`, `src/client/features/payslips/PayslipDetail.tsx`, `src/client/features/payslips/api.ts`, `tests/client/payslip-import.test.tsx`, `tests/e2e/payslip.spec.ts`.

**Approach** — Add a Payslip option alongside CSV and Receipt independent of the receipt scanner flag. Use the existing import review patterns for loading, field errors, and save feedback. Show the printed and computed net amounts before the deposit selection step. Give link and create distinct confirmation text. On success, show the saved payroll breakdown and refresh existing ledger and payroll queries. Surface duplicate, conflict, and network retry outcomes while preserving the review.

**Test scenarios**

- Covers AE1. On a mobile viewport, upload a synthetic PDF, review and save it, and verify one Salary deposit and one saved detail.
- A PDF yields an unclassified line or inconsistent net. Correcting it updates the reconciliation and enables save. Cancel or sign out clears the in-memory file and preview. Signing in as the other partner exposes none of the first user's cached payroll data.
- Link an existing deposit and retry after an interrupted response. A duplicate prompts review and the user still sees one ledger entry.
- Intercept browser requests from file selection through save and verify that the PDF bytes, filename, and personal identifiers never leave the browser. CSV and receipt import remain reachable.

### U4. Report payroll by month and year

**Goal** — Show gross and net pay, each tax, pension contributions, and other deductions from imported slips. Covers R2, R3, R5, and R6. Depends on U2 and the detail view from U3.

**Files** — `src/client/routes/statistics/index.tsx`, `src/client/features/payslips/PayrollSummary.tsx`, `tests/client/payroll-summary.test.tsx`, `tests/worker/payslips.test.ts`, `tests/e2e/payslip.spec.ts`.

**Approach** — Extend Statistics with an owner-only Payroll view and year selector. Display DKK explicitly even when a secondary display currency is active. Show missing employer information as unavailable and label employer totals as reported contributions when some slips omit them. Link months to individual slips and link the empty state to Import.

**Test scenarios**

- Covers AE3. A December period paid in January rolls into January's payment year. Two slips paid in the same month sum the two taxes correctly.
- Missing employer values render as unavailable and existing employer contributions retain their own subtotal. Switching the global display currency keeps the source DKK amounts.
- Saving and removing a slip refresh payroll totals. Loading the budget or existing expense statistics continues to show only normal ledger activity.

---

## Verification Contract

- Check parser, Worker, and UI tests in the existing Vitest suites. Use synthetic fixtures that reproduce the supplied template's columns, signs, and repeated footer totals. A local validation with the supplied PDF confirms the real layout without committing it or writing to production.
- Run the repository's type check, lint, test, build, and Playwright scripts. Verify the bundled parser worker in a production build on a mobile viewport and desktop.
- Verify a fresh and upgraded local D1 database. Exercise a retry, an existing bank match, an import undo, both partner sessions, and a reload of the payroll report.

## Definition of Done

The supported sample layout imports and reconciles exactly. Payroll reports expose both withholding categories and employee contributions while counting one net deposit in the shared budget. Repeat saves, stale links, and transaction deletions preserve that accounting. The built app keeps the original document on-device, and the new reports enforce owner access. Desktop and mobile verification pass.
