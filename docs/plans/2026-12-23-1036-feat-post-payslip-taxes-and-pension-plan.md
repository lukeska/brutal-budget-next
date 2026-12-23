---
title: Post payslip taxes and pension to the ledger
type: feat
date: 2026-12-23
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Post payslip taxes and pension to the ledger

## Goal Capsule

Record withheld taxes as expenses and pension contributions as movements into pension accounts. Preserve the actual take-home deposit shown in bank history and derive the postings from the reviewed payslip.

## Product Contract

### Summary

The import review shows a posting preview alongside the payslip reconciliation. The shared budget records gross Salary income and expenses under **Taxes → A-skat** and **Taxes → AM-bidrag**. The take-home amount moves into the receiving bank account, and the employee pension amount moves into a selected DKK pension account. The Payroll view still shows the underlying document breakdown.

### Problem Frame

Today the importer posts take-home pay as Salary income. Withholding and pension contributions appear only inside Payroll, so regular expense reports omit the tax amounts and pension accounts receive no balance movement.

### Requirements

- R1. Post A-skat and AM-bidrag as separate expenses that roll up to Taxes in the Month and Statistics views. Seed the category tree for new households and reuse matching categories in existing households. Create missing defaults when the first posting is confirmed. Post tax refunds as income under **Tax refunds**, retaining the original tax code in the payslip.
- R2. Post employee pension contributions as transfers to a selected active DKK pension account. Support creating the pension account during review. Offer a separate ATP destination so contributions can be tracked per scheme. If an employer contribution is printed, credit the relevant account as separately labeled **Employer pension contribution** income. Surface these credits as pension funding in the preview and reporting. Omitted employer amounts create no entry.
- R3. Record one bank credit for the exact net amount. Post gross cash pay to a dedicated DKK payroll clearing account and use it to fund the net transfer, the tax expenses, and employee contributions. Assign other cash deductions to an appropriate expense category, with **Payroll deductions** as a fallback. Non-cash benefits contribute no ledger movement. Each posting group must net to zero in the clearing account in DKK.
- R4. During review, show the posting dates, bank destination, pension destinations, expense categories, and amounts. Explain that payroll entries and pension balances will be visible in the shared budget. Continue to restrict the saved payslip and detailed Payroll view to the importing user.
- R5. Keep the existing source-file and payroll duplicate checks. Create, upgrade, and reverse a posting group atomically. Separate imports of identical files or repeated confirms must converge on one group. Link an already-imported Salary deposit without adding a bank movement. Preserve its ID, destination, amount, actual bank date, and CSV provenance.
- R6. Existing payslips gain a **Post to ledger** action with the same preview. Keep existing accounting until the user confirms each upgrade. For a slip with an unlinked deposit, require an explicit choice of existing deposit or new bank transfer. Keep the printed payment date for Payroll reports.
- R7. Make **Undo payroll posting** restore the net-only accounting. Remove the generated gross, tax, deduction, and pension entries as a group. Keep the original bank movement as an income entry and keep the saved payslip available for review. Removing a fully posted payslip must first undo the posting, with the bank movement preserved.

### Acceptance Example

For the synthetic Danløn fixture with 50,000 DKK gross pay and 31,094 DKK take-home pay, the bank receives one credit of 31,094 DKK. A-skat contributes 9,865 DKK and AM-bidrag 3,592 DKK to Taxes. The pension account gets 5,000 DKK and the ATP destination gets 99 DKK. The 350 DKK lunch deduction is an expense. The DKK clearing balance returns to zero, and ordinary expenses include 13,807 DKK from payroll. A printed employer contribution adds a separate pension-account credit.

### Assumptions

- The feature posts to the existing shared ledger. This makes gross salary, posted taxes, other deductions, and pension movements visible to both partners. The private document-level breakdown keeps its current access rules. Show this explicitly before posting, including on an upgrade.
- Employer-funded contributions increase pension assets and appear as a distinct income category in the shared totals. The bank account still contains only take-home cash. The app tracks contributions from the payslip. Pension returns, provider fees, and portfolio valuation are outside this change.
- Use one system DKK clearing account per importing user. Expose it only in payroll posting detail and ledger records where it explains a transfer. Keep it out of ordinary account pickers, reconciliation, and balance summaries. Pension accounts remain visible as accounts with their own balances.

## Planning Contract

### Ledger and lifecycle decisions

- Use the current income, expense, and transfer types so existing category and balance calculations pick up the postings. Use the printed pay date for generated rows. Retain the actual booking date of an already-imported bank movement. A clearing balance can temporarily show money in transit when those dates differ, but the complete posting group must balance. Initialize base-currency valuation using the existing FX service.
- Add a stable posting-group reference and record the role of each generated entry. Persist the original state of a converted net Salary entry so undo can restore it while preserving its identity and bank details. Represent legacy slips through the absence of a full posting group. Migration adds schema only. The original implementation plan is in `docs/plans/2026-12-23-0946-feat-danish-payslip-import-plan.md`.
- For an existing deposit, replace its income classification with an incoming transfer from clearing in the same D1 batch that posts the rest of the payroll. Preserve the bank-facing amount and account history. Put this transition in the dedicated payroll service because general entry edits keep their type fixed. Reuse shared account, category, entry, and FX validation.
- Protect posting-owned entries from individual destructive edits, deletion, and unlinking. Route corrections through the group-level undo. Check CSV batch undo explicitly. If a batch contains a linked, fully posted deposit, show the required payroll undo step before allowing the CSV batch to be removed. Reject changing referenced pension destinations midway through a confirm and keep the prior posting intact on failure.
- Preserve cash direction on reversals. Route tax refunds into clearing and reverse an employee contribution transfer when the slip returns that money. Warn during a later bank CSV preview when a same-account, same-amount DKK income row near the payment date matches a posted payroll transfer. Require a skip or explicit confirmation for those candidates, since a match by date and amount alone can be coincidental.
- Make the confirm operation cover the full accounting result, including new categories or accounts created as part of the posting. Recheck the target entry version, ledger references, accepted preview, and uniqueness at write time. Reuse the current payslip duplicate behavior and provide stable group IDs for retries. Keep payroll metadata out of the original PDF upload path.

```mermaid
flowchart LR
  Gross[Gross Salary income] --> Clearing[DKK payroll clearing]
  Clearing --> Bank[One net transfer to bank]
  Clearing --> Tax[A-skat and AM-bidrag expenses]
  Clearing --> Deductions[Other cash deductions]
  Clearing --> Pension[Employee transfers to pension or ATP]
  Employer[Employer contribution income] --> Pension
```

## Implementation Units

### U1. Define the posting preview and defaults

Map confirmed payroll lines in `src/shared/schemas/payslip.ts` to a balanced list of proposed entries. Define stable role identifiers for Salary income, tax and deduction expenses, pension transfers, employer credits, and the net deposit. Extend `src/worker/db/default-categories.ts` with the tax tree and matching income defaults. Add a pure planning test in `tests/shared/payroll-posting.test.ts` covering rounded amounts, the synthetic fixture, a tax refund, missing employer contributions, and invalid or archived selections. Check the clearing total before every save.

### U2. Persist or undo the posting atomically

Extend `src/worker/db/schema.ts` and create an additive migration. Implement the ledger transition in `src/worker/services/payslips.ts` and `src/worker/services/entries.ts`, using the auth and batch patterns already present. Protect related mutations in `src/worker/routes/payslips.ts`, `src/worker/routes/entries.ts`, `src/worker/routes/accounts.ts`, and `src/worker/routes/import.ts`. Extend `tests/worker/payslips.test.ts` and `tests/worker/import.test.ts` for an existing CSV deposit, a new bank transfer, a previously saved payslip, a repeated or concurrent confirm, a failed write, exact undo, and CSV duplicate review and undo.

### U3. Expose posting preview and account selection

Update `src/client/features/import/PayslipImport.tsx`, `src/client/features/payslips/PayslipDetail.tsx`, the account selectors, and the duplicate review in `src/client/features/import/ImportWizard.tsx`. Show the difference between the amount booked to the bank and the contributions booked to pension. Show the shared-ledger visibility notice once at confirmation. Offer posting and undo for previously saved slips. Add browser coverage in `tests/e2e/payslip.spec.ts` for new import, link to an existing bank entry, and manual upgrade and undo on mobile and desktop.

### U4. Verify budget and balance reporting

Confirm that the normal Month, Accounts, Categories, and Statistics views consume the generated entry types correctly. Update account views for the clearing account and add a visible distinction for pension assets where balances are displayed alongside bank cash. Keep the Payroll view based on the saved payslip lines. Extend `tests/worker/month.test.ts`, `tests/worker/stats.test.ts`, and `tests/worker/accounts.test.ts` to verify both tax categories, net bank cash, pension balances, and a linked deposit whose date crosses a month boundary.

## Verification Contract

- Run lint, type checking, the full test suite, the production build, and desktop and mobile payslip browser tests.
- Exercise an upgraded database with historical slips, CSV income entries, and a reconciled account. Compare the bank movement and reconciliation before upgrade, after posting, and after undo.
- Check a non-DKK household base currency and confirm that the original DKK pension and bank amounts remain exact while budget reports follow the existing FX rules.

## Definition of Done

Withheld taxes appear in ordinary expense reports, pension contributions change the right account balances, and the bank ledger shows one take-home movement. Existing slips can be upgraded with review, and retries, reversals, or a failed write preserve consistent accounting.
