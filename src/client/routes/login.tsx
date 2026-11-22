import type { SaltResponse } from "@shared/auth";
import { IconAlertCircle } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { type FormEvent, useId, useState } from "react";
import { Brand } from "@/components/layout/Brand";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { deriveKey } from "../features/auth/derive-key";
import { meQueryKey } from "../features/auth/use-me";
import { ApiError, api } from "../lib/api";
import { safeNext } from "../lib/safe-next";

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>): { next?: string } =>
    search.next === undefined ? {} : { next: safeNext(search.next) },
  component: LoginPage,
});

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Wrong email or password.";
    if (err.status === 429) return "Too many attempts. Wait a few minutes and try again.";
    if (err.code === "misconfigured") return "This deployment is misconfigured. Check its secrets.";
  }
  return "Something went wrong. Try again.";
}

function LoginPage() {
  const { next } = Route.useSearch();
  const router = useRouter();
  const queryClient = useQueryClient();
  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { salt, params } = await api.post<SaltResponse>("/api/auth/salt", { email });
      const key = await deriveKey(password, salt, params);
      await api.post("/api/auth/login", { email, key });
      // "all": the login screen has no observer of this query, so the default "active" would leave a
      // cached signed-out answer in place and the root gate would send the user straight back here.
      await queryClient.invalidateQueries({ queryKey: meQueryKey, refetchType: "all" });
      router.history.push(safeNext(next));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-muted/40 px-4 py-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <h1 className="flex justify-center">
          <Brand />
        </h1>
        <Card>
          <CardHeader className="text-center">
            <CardTitle className="text-xl">Welcome back</CardTitle>
            <CardDescription>Log in to your household's budget.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onSubmit}>
              <FieldGroup className="gap-5">
                <Field className="gap-2">
                  <FieldLabel htmlFor={`${id}-email`}>Email</FieldLabel>
                  <Input
                    id={`${id}-email`}
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Field>
                <Field className="gap-2">
                  <FieldLabel htmlFor={`${id}-password`}>Password</FieldLabel>
                  <Input
                    id={`${id}-password`}
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </Field>
                {error && (
                  <p
                    role="alert"
                    className="flex items-start gap-2 rounded-2xl bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    <IconAlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    {error}
                  </p>
                )}
                <Button type="submit" size="lg" className="w-full text-base" disabled={busy}>
                  {busy ? "Logging in…" : "Log in"}
                </Button>
              </FieldGroup>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
