import {
  depositLink,
  payrollUpgradeSchema,
  payslipDepositSearch,
  payslipSaveSchema,
} from "@shared/schemas/payslip";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../lib/env";
import { validate } from "../lib/validate";
import { postingLocked, undoPayrollPosting } from "../services/payroll-posting";
import {
  changeDeposit,
  findDeposits,
  getPayslip,
  listPayslips,
  postSavedPayslip,
  requirePayslipOwner,
  savePayslip,
} from "../services/payslips";

const id = z.object({ id: z.uuid() });

export const payslipRoutes = new Hono<AppEnv>()
  .get("/payslips", validate("query", z.object({ year: z.string().regex(/^\d{4}$/) })), async (c) =>
    c.json(await listPayslips(c.env.DB, c.var.user.id, c.req.valid("query").year)),
  )
  .post("/payslips/deposits", validate("json", payslipDepositSearch), async (c) => {
    const { payDate, netMinor, ownerId = c.var.user.id } = c.req.valid("json");
    await requirePayslipOwner(c.env.DB, ownerId);
    return c.json(await findDeposits(c.env.DB, ownerId, payDate, netMinor));
  })
  .post("/payslips", validate("json", payslipSaveSchema), async (c) => {
    const { slip, replay } = await savePayslip(c.env.DB, c.var.user.id, c.req.valid("json"));
    return c.json(slip, replay ? 200 : 201);
  })
  .get("/payslips/:id", validate("param", id), async (c) =>
    c.json(await getPayslip(c.env.DB, c.var.user.id, c.req.valid("param").id)),
  )
  .post("/payslips/:id/posting", validate("param", id), validate("json", payrollUpgradeSchema), async (c) =>
    c.json(await postSavedPayslip(c.env.DB, c.var.user.id, c.req.valid("param").id, c.req.valid("json"))),
  )
  .delete(
    "/payslips/:id/posting/:postingId",
    validate("param", id.extend({ postingId: z.uuid() })),
    async (c) => {
      const { id, postingId } = c.req.valid("param");
      await undoPayrollPosting(c.env.DB, c.var.user.id, id, postingId);
      return c.json(await getPayslip(c.env.DB, c.var.user.id, id));
    },
  )
  .patch("/payslips/:id/deposit", validate("param", id), validate("json", depositLink), async (c) =>
    c.json(await changeDeposit(c.env.DB, c.var.user.id, c.req.valid("param").id, c.req.valid("json"))),
  )
  .delete("/payslips/:id/deposit", validate("param", id), async (c) =>
    c.json(await changeDeposit(c.env.DB, c.var.user.id, c.req.valid("param").id, null)),
  )
  .delete("/payslips/:id", validate("param", id), async (c) => {
    const { meta } =
      await c.env.DB.prepare(`DELETE FROM payslips WHERE id = ?1 AND (user_id = ?2 OR imported_by = ?2)
      AND NOT EXISTS (SELECT 1 FROM payroll_postings WHERE payslip_id = payslips.id)`)
        .bind(c.req.valid("param").id, c.var.user.id)
        .run();
    if (
      !meta.changes &&
      (await c.env.DB.prepare(`SELECT g.id FROM payroll_postings g JOIN payslips p ON p.id = g.payslip_id
      WHERE p.id = ?1 AND (p.user_id = ?2 OR p.imported_by = ?2)`)
        .bind(c.req.valid("param").id, c.var.user.id)
        .first())
    )
      throw postingLocked();
    return c.body(null, 204);
  });
