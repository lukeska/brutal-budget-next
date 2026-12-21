export type SessionUser = { id: string; tokenHash: string };

export type AppEnv = {
  Bindings: Omit<Env, "RECEIPTS_ENABLED"> & {
    RECEIPTS_ENABLED?: string;
    RECEIPT_SCAN_MODEL?: string;
    GROQ_API_KEY?: string;
  };
  Variables: { user: SessionUser };
};
