import type { MeResponse } from "@shared/auth";
import { CURRENCIES, CURRENCY_CODES } from "@shared/money";
import type { SettingsResponse, ThemeChoice } from "@shared/schemas/settings";
import { IconFileImport, IconKey, IconLock } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Page } from "@/components/ui/page";
import { Segmented } from "@/components/ui/segmented";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { meQueryKey, useMe } from "../../features/auth/use-me";
import {
  changeEmail,
  changePassword,
  resetPartnerPassword,
  settingsQueryKey,
  temporaryPassword,
  useSettings,
  useUpdateProfile,
} from "../../features/settings/api";
import { ApiError } from "../../lib/api";
import { setTheme } from "../../lib/theme";

export const Route = createFileRoute("/settings/")({
  component: SettingsPage,
});

const MIN_PASSWORD = 8;

const THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Your current password is wrong.";
    if (err.status === 409) return "That email is already used by your partner.";
    if (err.status === 429) return "Too many attempts. Wait a few minutes and try again.";
    if (err.status === 422) return "Check the values and try again.";
  }
  return "Something went wrong. Try again.";
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: "long" });
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <h2 className="font-heading text-lg font-semibold tracking-tight">{title}</h2>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-6">{children}</CardContent>
    </Card>
  );
}

/** A labelled control: the label points at the control through a generated id. */
function LabeledField({
  label,
  description,
  children,
}: {
  label: string;
  description?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children(id)}
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return <FieldError>{message}</FieldError>;
}

function PasswordForm({ email, onDone }: { email: string; onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (next.length < MIN_PASSWORD)
      return setError(`The new password needs at least ${MIN_PASSWORD} characters.`);
    if (next !== confirm) return setError("The new passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      await changePassword(email, current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form aria-label="Change password" className="max-w-sm" onSubmit={onSubmit}>
      <FieldGroup className="gap-5">
        <LabeledField label="Current password">
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="current-password"
              required
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          )}
        </LabeledField>
        <LabeledField label="New password" description={`At least ${MIN_PASSWORD} characters.`}>
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              required
              minLength={MIN_PASSWORD}
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
          )}
        </LabeledField>
        <LabeledField label="Confirm new password">
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          )}
        </LabeledField>
        <FormError message={error} />
        <Button type="submit" disabled={busy} className="self-start">
          {busy ? "Saving…" : "Change password"}
        </Button>
      </FieldGroup>
    </form>
  );
}

function ForcedPasswordChange({ me }: { me: MeResponse }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const by = me.passwordResetBy?.name;
  const at = me.passwordResetAt;

  async function onDone() {
    await queryClient.invalidateQueries({ queryKey: meQueryKey });
    toast("Password changed.");
    await navigate({ to: "/" });
  }

  return (
    <Page title="Choose a new password">
      <Card className="max-w-lg">
        <CardHeader className="grid-cols-[auto_1fr] items-center gap-x-4">
          <span className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
            <IconLock aria-hidden="true" className="size-5" />
          </span>
          <p role="status" className="text-sm text-muted-foreground">
            {by && at
              ? `Your password was reset by ${by} on ${formatDate(at)}. Choose a new password to continue.`
              : "Choose a new password to continue."}
          </p>
        </CardHeader>
        <CardContent>
          <PasswordForm email={me.email} onDone={onDone} />
        </CardContent>
      </Card>
    </Page>
  );
}

function ProfileSection({ settings }: { settings: SettingsResponse }) {
  const queryClient = useQueryClient();
  const update = useUpdateProfile();
  const [name, setName] = useState(settings.me.name);
  const [email, setEmail] = useState(settings.me.email);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function onSaveName(event: FormEvent) {
    event.preventDefault();
    update.mutate({ name }, { onSuccess: () => toast("Name saved.") });
  }

  async function onChangeEmail(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await changeEmail(settings.me.email, password, email);
      setPassword("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: settingsQueryKey }),
        queryClient.invalidateQueries({ queryKey: meQueryKey }),
      ]);
      toast("Email changed.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Profile" description="How you appear to your partner, and the email you log in with.">
      <form aria-label="Name" className="max-w-sm" onSubmit={onSaveName}>
        <FieldGroup className="gap-4">
          <LabeledField label="Name">
            {(id) => (
              <Input
                id={id}
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </LabeledField>
          <Button
            type="submit"
            variant="outline"
            className="self-start"
            disabled={update.isPending || name.trim() === settings.me.name}
          >
            Save name
          </Button>
        </FieldGroup>
      </form>
      <Separator />
      <form aria-label="Change email" className="max-w-sm" onSubmit={onChangeEmail}>
        <FieldGroup className="gap-4">
          <LabeledField label="Email">
            {(id) => (
              <Input
                id={id}
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            )}
          </LabeledField>
          {email.trim().toLowerCase() !== settings.me.email && (
            <LabeledField label="Current password">
              {(id) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </LabeledField>
          )}
          <FormError message={error} />
          <Button
            type="submit"
            variant="outline"
            className="self-start"
            disabled={busy || email.trim().toLowerCase() === settings.me.email}
          >
            {busy ? "Saving…" : "Change email"}
          </Button>
        </FieldGroup>
      </form>
    </Section>
  );
}

function DisplaySection({ settings }: { settings: SettingsResponse }) {
  const update = useUpdateProfile();
  const [theme, setThemeChoice] = useState<ThemeChoice>(settings.me.theme);
  const options = CURRENCY_CODES.filter((code) => code !== settings.household.baseCurrency);

  function onTheme(next: ThemeChoice) {
    setThemeChoice(next);
    setTheme(next);
    update.mutate({ theme: next });
  }

  return (
    <Section title="Display">
      <FieldGroup className="max-w-sm gap-6">
        <LabeledField
          label="Secondary currency"
          description="Totals can switch to it, converted at the latest rate."
        >
          {(id) => (
            <NativeSelect
              id={id}
              value={settings.me.secondaryCurrency ?? ""}
              disabled={update.isPending}
              onChange={(e) => {
                const value = e.target.value;
                update.mutate({
                  secondaryCurrency: value === "" ? null : (value as (typeof options)[number]),
                });
              }}
            >
              <option value="">None</option>
              {options.map((code) => (
                <option key={code} value={code}>
                  {code} · {CURRENCIES[code].name}
                </option>
              ))}
            </NativeSelect>
          )}
        </LabeledField>
        <Field>
          <span className="text-sm font-medium">Theme</span>
          <Segmented aria-label="Theme" options={THEME_OPTIONS} value={theme} onChange={onTheme} />
        </Field>
      </FieldGroup>
    </Section>
  );
}

function PartnerSection({ settings }: { settings: SettingsResponse }) {
  const partner = settings.partner;
  const [password, setPassword] = useState("");
  const [temporary, setTemporary] = useState(() => temporaryPassword());
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!partner) return null;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await resetPartnerPassword(settings.me.email, password, temporary);
      setPassword("");
      setDone(temporary);
      setTemporary(temporaryPassword());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Partner"
      description={`Sets a temporary password for ${partner.name} and signs them out everywhere. They choose a new one at their next login.`}
    >
      <form aria-label={`Reset ${partner.name}'s password`} className="max-w-sm" onSubmit={onSubmit}>
        <FieldGroup className="gap-5">
          <div className="flex items-center gap-3 rounded-2xl bg-muted/60 p-4">
            <IconKey aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            <div className="flex flex-col gap-0.5">
              <span className="text-sm text-muted-foreground">Temporary password</span>
              <span className="font-numbers text-lg font-medium">{temporary}</span>
            </div>
          </div>
          <LabeledField label="Your current password">
            {(id) => (
              <Input
                id={id}
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
          </LabeledField>
          <FormError message={error} />
          {done && (
            <p role="status" className="rounded-2xl bg-positive/10 p-3 text-sm">
              Done. Give {partner.name} the temporary password <span className="font-numbers">{done}</span>.
            </p>
          )}
          <Button type="submit" variant="destructive" className="self-start" disabled={busy}>
            {busy ? "Resetting…" : `Reset ${partner.name}'s password`}
          </Button>
        </FieldGroup>
      </form>
    </Section>
  );
}

function HouseholdSection({ settings }: { settings: SettingsResponse }) {
  const { baseCurrency, timezone } = settings.household;
  return (
    <Section
      title="Household"
      description="These were fixed at setup. Changing them would rewrite the value of every past entry, so they can't be edited."
    >
      <dl className="grid max-w-sm grid-cols-[auto_1fr] gap-x-6 gap-y-3 rounded-2xl bg-muted/60 p-4">
        <dt className="text-sm text-muted-foreground">Base currency</dt>
        <dd className="font-numbers font-medium">{baseCurrency}</dd>
        <dt className="text-sm text-muted-foreground">Time zone</dt>
        <dd className="font-medium">{timezone}</dd>
      </dl>
    </Section>
  );
}

function isForced(search: unknown, me: MeResponse | null | undefined): boolean {
  const flag = (search as Record<string, unknown> | undefined)?.["force-password"];
  return flag === 1 || flag === "1" || flag === true || me?.mustChangePassword === true;
}

export function SettingsPage() {
  const search = useRouterState({ select: (s) => s.location.search });
  const me = useMe();
  const forced = isForced(search, me.data);
  const settings = useSettings(!forced);

  if (forced) {
    return me.data ? <ForcedPasswordChange me={me.data} /> : <Page title="Settings">{null}</Page>;
  }
  if (!settings.data || !me.data) {
    return (
      <Page title="Settings">
        {settings.isError ? (
          <FormError message="Couldn't load settings." />
        ) : (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-48 rounded-2xl" />
            <Skeleton className="h-48 rounded-2xl" />
          </div>
        )}
      </Page>
    );
  }
  const email = me.data.email;
  return (
    <Page title="Settings">
      <div className="flex flex-col gap-6">
        <ProfileSection key={settings.data.me.email} settings={settings.data} />
        <Section title="Password">
          <PasswordForm email={email} onDone={() => toast("Password changed.")} />
        </Section>
        <DisplaySection settings={settings.data} />
        <PartnerSection settings={settings.data} />
        <HouseholdSection settings={settings.data} />
        <Section
          title="Import"
          description="Bring in expenses and income from a CSV file, for example your history from another app."
        >
          <Button variant="outline" className="self-start" asChild>
            <Link to="/import">
              <IconFileImport data-icon="inline-start" />
              Import from CSV
            </Link>
          </Button>
        </Section>
      </div>
    </Page>
  );
}
