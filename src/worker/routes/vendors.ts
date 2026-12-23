import { VENDOR_MAX } from "@shared/schemas/entry";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../lib/env";
import { validate } from "../lib/validate";
import { searchVendors } from "../services/vendors";

export const vendorsRoutes = new Hono<AppEnv>().get(
  "/vendors",
  validate("query", z.object({ search: z.string().trim().max(VENDOR_MAX).default("") })),
  async (c) => c.json(await searchVendors(c.env.DB, c.req.valid("query").search)),
);
