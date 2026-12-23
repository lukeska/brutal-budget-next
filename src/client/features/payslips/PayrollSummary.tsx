import type { PayrollCode, Payslip } from "@shared/schemas/payslip";
import { Link } from "@tanstack/react-router";
import { Money } from "../../components/ui/money";
import { usePayroll } from "./api";

const monthFormat = new Intl.DateTimeFormat(undefined, { month: "long", timeZone: "UTC" });

function totals(slips: Payslip[]) {
  const lines = new Map<PayrollCode, number>();
  let net = 0;
  let employerCount = 0;
  for (const slip of slips) {
    net += slip.netMinor;
    if (slip.lines.some(({ code }) => code === "employer_pension" || code === "employer_atp"))
      employerCount++;
    for (const { code, amountMinor } of slip.lines) lines.set(code, (lines.get(code) ?? 0) + amountMinor);
  }
  const value = (code: PayrollCode) => lines.get(code) ?? 0;
  return {
    net,
    value,
    taxes: value("a_skat") + value("am_bidrag"),
    employee: value("employee_pension") + value("employee_atp"),
    employerLabel:
      employerCount > 0 && employerCount < slips.length
        ? "Reported employer contributions"
        : "Employer contributions",
    employer: employerCount ? value("employer_pension") + value("employer_atp") : undefined,
    employerPension: lines.get("employer_pension"),
    employerAtp: lines.get("employer_atp"),
    other: value("lunch") + value("other_deduction"),
  };
}

function Amount({ label, minor }: { label: string; minor: number | undefined }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt>{label}</dt>
      <dd>{minor === undefined ? "Unavailable" : <Money currency="DKK" minor={minor} />}</dd>
    </div>
  );
}

export function PayrollSummary({ ownerId, year }: { ownerId: string; year: number }) {
  const query = usePayroll(ownerId, year);
  if (query.isPending) return <p role="status">Loading payroll…</p>;
  if (query.isError) return <p role="alert">Payroll could not be loaded.</p>;
  const slips = query.data.filter((slip) => slip.ownerId === ownerId);
  const partnerSlips = query.data.filter((slip) => slip.ownerId !== ownerId);
  return (
    <div className="space-y-4">
      {slips.length ? (
        <OwnPayroll slips={slips} />
      ) : (
        <div className="space-y-2 rounded-2xl border bg-card p-4">
          <p>No payslips for {year}.</p>
          <Link to="/import" search={{ mode: "payslip" }} className="text-primary underline">
            Import a payslip
          </Link>
        </div>
      )}
      {partnerSlips.length > 0 && (
        <section className="space-y-3 rounded-2xl border bg-card p-4 sm:p-6">
          <h2 className="text-lg font-semibold">Imported for your partner</h2>
          <ul className="space-y-2 text-sm">
            {partnerSlips.map((slip) => (
              <li key={slip.id}>
                <Link
                  to="/import"
                  search={{ mode: "payslip", payslip: slip.id }}
                  className="text-primary underline"
                >
                  {slip.ownerName} · {slip.payDate} · <Money currency="DKK" minor={slip.netMinor} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function OwnPayroll({ slips }: { slips: Payslip[] }) {
  const annual = totals(slips);
  const months = new Map<string, Payslip[]>();
  for (const slip of slips) {
    const month = slip.payDate.slice(0, 7);
    const group = months.get(month);
    if (group) group.push(slip);
    else months.set(month, [slip]);
  }
  return (
    <>
      <section className="space-y-4 rounded-2xl border bg-card p-4 sm:p-6">
        <h2 className="text-lg font-semibold">Payroll totals in DKK</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <dl className="space-y-2">
            <Amount label="Gross pay" minor={annual.value("gross")} />
            <Amount label="Net pay" minor={annual.net} />
            <Amount label="Taxes withheld" minor={annual.taxes} />
            <Amount label="A-skat" minor={annual.value("a_skat")} />
            <Amount label="AM-bidrag" minor={annual.value("am_bidrag")} />
          </dl>
          <dl className="space-y-2">
            <Amount label="Employee contributions" minor={annual.employee} />
            <Amount label="Employee pension" minor={annual.value("employee_pension")} />
            <Amount label="Employee ATP" minor={annual.value("employee_atp")} />
            <Amount label={annual.employerLabel} minor={annual.employer} />
            {annual.employer !== undefined && (
              <>
                <Amount label="Reported employer pension" minor={annual.employerPension} />
                <Amount label="Reported employer ATP" minor={annual.employerAtp} />
              </>
            )}
            <Amount label="Other deductions" minor={annual.other} />
          </dl>
        </div>
      </section>
      <section className="space-y-3 rounded-2xl border bg-card p-4 sm:p-6">
        <h2 className="text-lg font-semibold">Monthly payroll</h2>
        {[...months].map(([month, group]) => {
          const summary = totals(group);
          return (
            <details key={month} className="rounded-xl bg-muted/50 p-3">
              <summary className="cursor-pointer font-medium">
                {monthFormat.format(new Date(`${month}-01T00:00:00Z`))} ·{" "}
                <Money currency="DKK" minor={summary.net} /> net pay
              </summary>
              <dl className="my-3 space-y-1 text-sm">
                <Amount label="Gross pay" minor={summary.value("gross")} />
                <Amount label="Taxes withheld" minor={summary.taxes} />
                <Amount label="A-skat" minor={summary.value("a_skat")} />
                <Amount label="AM-bidrag" minor={summary.value("am_bidrag")} />
                <Amount label="Employee contributions" minor={summary.employee} />
                <Amount label="Employee pension" minor={summary.value("employee_pension")} />
                <Amount label="Employee ATP" minor={summary.value("employee_atp")} />
                <Amount label={summary.employerLabel} minor={summary.employer} />
                <Amount label="Other deductions" minor={summary.other} />
              </dl>
              <ul className="space-y-2 text-sm">
                {group.map((slip) => (
                  <li key={slip.id}>
                    <Link
                      to="/import"
                      search={{ mode: "payslip", payslip: slip.id }}
                      className="text-primary underline"
                    >
                      Payslip paid {slip.payDate} · <Money currency="DKK" minor={slip.netMinor} />
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
      </section>
    </>
  );
}
