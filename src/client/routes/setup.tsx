import { DEFAULT_ARGON2 } from "@shared/auth";
import { CURRENCIES, CURRENCY_CODES, type CurrencyCode, parseAmount } from "@shared/money";
import { isTimeZone, type SetupRequest, type SetupStatus } from "@shared/setup";
import { IconAlertCircle, IconArrowLeft, IconCircleCheck } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { Brand } from "@/components/layout/Brand";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { deriveKey, newSalt } from "../features/auth/derive-key";
import { meQueryKey } from "../features/auth/use-me";
import { ApiError, api } from "../lib/api";

export const Route = createFileRoute("/setup")({
  component: SetupPage,
});

const setupStatusKey = ["setup", "status"] as const;
const MIN_PASSWORD_LENGTH = 8;
const STEPS = ["token", "household", "partner1", "partner2", "account", "categories"] as const;
type Step = (typeof STEPS)[number];

type Partner = { name: string; email: string; password: string; confirm: string };
const emptyPartner: Partner = { name: "", email: "", password: "", confirm: "" };

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** A signed amount typed by the user, e.g. "-120.50", in minor units; null when it doesn't parse. */
function parseSigned(input: string, currency: CurrencyCode): number | null {
  const trimmed = input.trim();
  const negative = trimmed.startsWith("-");
  const result = parseAmount(negative ? trimmed.slice(1) : trimmed, currency);
  if (!result.ok) return null;
  return negative ? -result.minor : result.minor;
}

/** Derives a partner's login key on this device; only the key and its new salt leave the browser. */
async function securePartner(p: Partner): Promise<SetupRequest["partners"][number]> {
  const salt = newSalt();
  return { name: p.name, email: p.email, salt, key: await deriveKey(p.password, salt, DEFAULT_ARGON2) };
}

function misconfiguredMessage(err: ApiError): string {
  const detail =
    err.body && typeof err.body === "object" && "detail" in err.body && typeof err.body.detail === "string"
      ? err.body.detail
      : "A required secret is missing or too short.";
  return `${detail}. Generate a stronger value with \`openssl rand -base64 48\`, set it as a secret on this Worker (Cloudflare dashboard → Settings → Variables and Secrets, or \`npx wrangler secret put <NAME>\`), then reload.`;
}

function submitErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 403) return "That setup token is wrong.";
    if (err.status === 404) return "This deployment is already set up.";
    if (err.status === 409) return "The two partners need different email addresses.";
    if (err.status === 422) return "Some details aren't valid. Go back and check them.";
    if (err.status === 429) return "Too many attempts. Wait a minute and try again.";
    if (err.code === "misconfigured") return misconfiguredMessage(err);
  }
  return "Something went wrong. Try again.";
}

/** A labelled control with an optional hint; the control gets the id and describedby to wire up. */
function SetupField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (id: string, describedBy: string | undefined) => ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <Field className="gap-2">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children(id, hint ? hintId : undefined)}
      {hint && <FieldDescription id={hintId}>{hint}</FieldDescription>}
    </Field>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-2xl bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      <IconAlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 break-words">{children}</p>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-muted/40 px-4 py-10">
      <div className="flex w-full max-w-md flex-col gap-6">
        <h1 className="flex justify-center">
          <Brand />
        </h1>
        {children}
      </div>
    </main>
  );
}

function SetupPage() {
  const status = useQuery({
    queryKey: setupStatusKey,
    queryFn: () => api.get<SetupStatus>("/api/setup/status"),
    retry: false,
  });

  if (status.isPending) {
    return (
      <Shell>
        <Card>
          <CardContent className="flex flex-col gap-4">
            <span className="sr-only">Loading…</span>
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-11 w-full rounded-4xl" />
            <Skeleton className="h-11 w-full rounded-4xl" />
          </CardContent>
        </Card>
      </Shell>
    );
  }
  if (status.isError) {
    const err = status.error;
    return (
      <Shell>
        <Card>
          <CardContent>
            <Alert>
              {err instanceof ApiError && err.code === "misconfigured"
                ? misconfiguredMessage(err)
                : "Couldn't reach the server. Reload to try again."}
            </Alert>
          </CardContent>
        </Card>
      </Shell>
    );
  }
  if (!status.data.needsSetup) {
    return (
      <Shell>
        <Card>
          <CardHeader className="text-center">
            <div className="mx-auto mb-1 flex size-12 items-center justify-center rounded-full bg-positive/10 text-positive">
              <IconCircleCheck className="size-6" aria-hidden="true" />
            </div>
            <CardTitle className="text-lg">This household is already set up.</CardTitle>
          </CardHeader>
          <CardFooter>
            <Button asChild size="lg" className="w-full text-base">
              <Link to="/login">Log in</Link>
            </Button>
          </CardFooter>
        </Card>
      </Shell>
    );
  }
  return <Wizard />;
}

const STEP_TITLE: Record<Step, string> = {
  token: "Setup token",
  household: "Household",
  partner1: "Partner 1 (you)",
  partner2: "Partner 2",
  account: "First account",
  categories: "Categories",
};

const STEP_DESCRIPTION: Partial<Record<Step, string>> = {
  token: "The SETUP_TOKEN secret you chose when deploying. It proves this deployment is yours.",
};

function Wizard() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const checkboxId = useId();
  const [step, setStep] = useState<Step>("token");
  const [token, setToken] = useState("");
  const [baseCurrency, setBaseCurrency] = useState<CurrencyCode>("EUR");
  const [timezone, setTimezone] = useState(browserTimeZone);
  const [partners, setPartners] = useState<[Partner, Partner]>([emptyPartner, emptyPartner]);
  const [accountName, setAccountName] = useState("");
  const [accountCurrency, setAccountCurrency] = useState<CurrencyCode | null>(null);
  const [opening, setOpening] = useState("0");
  const [addDefaultCategories, setAddDefaultCategories] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "securing" | "saving">(null);

  const index = STEPS.indexOf(step);
  const currency = accountCurrency ?? baseCurrency;

  function go(to: Step) {
    setError(null);
    setStep(to);
  }

  function updatePartner(i: 0 | 1, patch: Partial<Partner>) {
    setPartners((prev) => {
      const next: [Partner, Partner] = [prev[0], prev[1]];
      next[i] = { ...next[i], ...patch };
      return next;
    });
  }

  function validate(): string | null {
    if (step === "household" && !isTimeZone(timezone.trim())) {
      return "Unknown time zone. Use a name like Europe/Rome.";
    }
    if (step === "partner1" || step === "partner2") {
      const p = partners[step === "partner1" ? 0 : 1];
      if (p.password.length < MIN_PASSWORD_LENGTH) {
        return `Use at least ${MIN_PASSWORD_LENGTH} characters for the password.`;
      }
      if (p.password !== p.confirm) return "The passwords don't match.";
      if (step === "partner2" && p.email.trim().toLowerCase() === partners[0].email.trim().toLowerCase()) {
        return "The two partners need different email addresses.";
      }
    }
    if (step === "account" && parseSigned(opening, currency) === null) {
      return `Enter the opening balance as a number, like ${CURRENCIES[currency].exponent ? "1250.00" : "1250"}.`;
    }
    return null;
  }

  async function submit() {
    const openingMinor = parseSigned(opening, currency);
    if (openingMinor === null) return go("account");
    setError(null);
    setBusy("securing");
    try {
      // One after the other: each derivation holds tens of MiB on the device.
      const first = await securePartner(partners[0]);
      const second = await securePartner(partners[1]);
      setBusy("saving");
      const body: SetupRequest = {
        setupToken: token,
        baseCurrency,
        timezone: timezone.trim(),
        argonParams: DEFAULT_ARGON2,
        partners: [first, second],
        account: { name: accountName, currency, openingMinor },
        addDefaultCategories,
      };
      await api.post("/api/setup", body);
      // "all": the login screen has no observer of this query, so the default "active" would leave a
      // cached signed-out answer in place and the root gate would send the user straight back here.
      await queryClient.invalidateQueries({ queryKey: meQueryKey, refetchType: "all" });
      queryClient.setQueryData<SetupStatus>(setupStatusKey, { needsSetup: false });
      await router.navigate({ to: "/" });
    } catch (err) {
      setBusy(null);
      setError(submitErrorMessage(err));
      if (err instanceof ApiError && err.status === 403) setStep("token");
      if (err instanceof ApiError && err.status === 404) {
        await queryClient.invalidateQueries({ queryKey: setupStatusKey });
      }
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = validate();
    if (problem) return setError(problem);
    const next = STEPS[index + 1];
    if (next) return go(next);
    void submit();
  }

  const description = STEP_DESCRIPTION[step];

  return (
    <Shell>
      <Card>
        <form className="contents" onSubmit={onSubmit}>
          <CardHeader className="gap-3">
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted-foreground">
                First-run setup · step <span className="font-numbers">{index + 1}</span> of{" "}
                <span className="font-numbers">{STEPS.length}</span>
              </p>
              <Progress value={((index + 1) / STEPS.length) * 100} aria-hidden="true" className="h-2" />
            </div>
            <h2 className="pt-2 font-heading text-xl font-semibold tracking-tight">{STEP_TITLE[step]}</h2>
            {description && <CardDescription>{description}</CardDescription>}
          </CardHeader>

          <CardContent>
            <FieldGroup className="gap-5">
              {step === "token" && (
                <SetupField label="Setup token">
                  {(id, describedBy) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      className="font-mono"
                      type="password"
                      autoComplete="off"
                      required
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                    />
                  )}
                </SetupField>
              )}

              {step === "household" && (
                <>
                  <SetupField
                    label="Base currency"
                    hint="All totals are shown in this currency. It can't change later."
                  >
                    {(id, describedBy) => (
                      <NativeSelect
                        id={id}
                        aria-describedby={describedBy}
                        value={baseCurrency}
                        onChange={(e) => setBaseCurrency(e.target.value as CurrencyCode)}
                      >
                        {CURRENCY_CODES.map((code) => (
                          <option key={code} value={code}>
                            {code} · {CURRENCIES[code].name}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </SetupField>
                  <SetupField label="Time zone" hint="Decides when a new day starts for the household.">
                    {(id, describedBy) => (
                      <Input
                        id={id}
                        aria-describedby={describedBy}
                        required
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                      />
                    )}
                  </SetupField>
                </>
              )}

              {(step === "partner1" || step === "partner2") && (
                <PartnerStep
                  key={step}
                  partner={partners[step === "partner1" ? 0 : 1]}
                  onChange={(patch) => updatePartner(step === "partner1" ? 0 : 1, patch)}
                />
              )}

              {step === "account" && (
                <>
                  <SetupField label="Account name" hint="For example: Joint account, Cash, Savings.">
                    {(id, describedBy) => (
                      <Input
                        id={id}
                        aria-describedby={describedBy}
                        required
                        maxLength={100}
                        value={accountName}
                        onChange={(e) => setAccountName(e.target.value)}
                      />
                    )}
                  </SetupField>
                  <SetupField label="Currency" hint="An account's currency can't change once it has entries.">
                    {(id, describedBy) => (
                      <NativeSelect
                        id={id}
                        aria-describedby={describedBy}
                        value={currency}
                        onChange={(e) => setAccountCurrency(e.target.value as CurrencyCode)}
                      >
                        {CURRENCY_CODES.map((code) => (
                          <option key={code} value={code}>
                            {code} · {CURRENCIES[code].name}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </SetupField>
                  <SetupField
                    label={`Opening balance (${CURRENCIES[currency].symbol})`}
                    hint="Use a minus sign for a debt."
                  >
                    {(id, describedBy) => (
                      <Input
                        id={id}
                        aria-describedby={describedBy}
                        className="h-16 rounded-3xl px-5 font-numbers text-3xl font-semibold md:h-16 md:text-3xl"
                        inputMode="decimal"
                        required
                        value={opening}
                        onChange={(e) => setOpening(e.target.value)}
                      />
                    )}
                  </SetupField>
                </>
              )}

              {step === "categories" && (
                <>
                  <Field
                    orientation="horizontal"
                    className="min-h-11 rounded-2xl border bg-input/20 px-4 py-3"
                  >
                    <Checkbox
                      id={checkboxId}
                      checked={addDefaultCategories}
                      onCheckedChange={(checked) => setAddDefaultCategories(checked === true)}
                    />
                    <FieldLabel htmlFor={checkboxId} className="text-base font-normal">
                      Add default expense and income categories
                    </FieldLabel>
                  </Field>
                  <FieldDescription>You can edit, add or archive categories later.</FieldDescription>
                </>
              )}

              {error && <Alert>{error}</Alert>}
            </FieldGroup>
          </CardContent>

          <CardFooter className="gap-3">
            {index > 0 && (
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={busy !== null}
                onClick={() => go(STEPS[index - 1] ?? "token")}
              >
                <IconArrowLeft data-icon="inline-start" aria-hidden="true" />
                Back
              </Button>
            )}
            <Button type="submit" size="lg" className="flex-1 text-base" disabled={busy !== null}>
              {busy === "securing"
                ? "Securing passwords…"
                : busy === "saving"
                  ? "Setting up…"
                  : step === "categories"
                    ? "Finish setup"
                    : "Next"}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </Shell>
  );
}

function PartnerStep({
  partner,
  onChange,
}: {
  partner: Partner;
  onChange: (patch: Partial<Partner>) => void;
}) {
  return (
    <>
      <SetupField label="Name">
        {(id) => (
          <Input
            id={id}
            required
            maxLength={100}
            autoComplete="off"
            value={partner.name}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        )}
      </SetupField>
      <SetupField label="Email">
        {(id) => (
          <Input
            id={id}
            type="email"
            required
            autoComplete="off"
            value={partner.email}
            onChange={(e) => onChange({ email: e.target.value })}
          />
        )}
      </SetupField>
      <SetupField label="Password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}>
        {(id, describedBy) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            type="password"
            required
            autoComplete="new-password"
            value={partner.password}
            onChange={(e) => onChange({ password: e.target.value })}
          />
        )}
      </SetupField>
      <SetupField label="Repeat password">
        {(id) => (
          <Input
            id={id}
            type="password"
            required
            autoComplete="new-password"
            value={partner.confirm}
            onChange={(e) => onChange({ confirm: e.target.value })}
          />
        )}
      </SetupField>
    </>
  );
}
