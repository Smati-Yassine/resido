import { interpolate, type Dictionary, type Locale } from "@/lib/i18n/dictionaries";
import type { CurrencyCode } from "@/lib/currency";
import { formatAmount, formatMoney, formatMonth, formatMonthShort, percent } from "@/lib/format";
import type { MethodShare, MonthFlow } from "@/lib/domain/overview/finance";
import { TrendChart, type TrendPoint } from "@/components/charts/TrendChart";

const METHOD_COLOR = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"] as const;

/** "YYYY-MM" of a date, and the months from one to another, both included. */
const monthOf = (d: Date) => d.toISOString().slice(0, 7);
function monthsBetween(from: Date, to: Date): string[] {
  const out: string[] = [];
  for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)); d <= to; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    out.push(monthOf(d));
  }
  return out;
}

/**
 * The balance at the end of each month of a cycle, from its start to `end`:
 * months without movements keep the balance, so the curve shows the flat
 * stretches too. The last point is `end` itself while the month runs.
 */
function balanceCurve(flows: MonthFlow[], opening: number, start: Date, end: Date): { month: string; t: number; v: number }[] {
  const byMonth = new Map(flows.map((f) => [f.month, f]));
  const points = [{ month: "", t: start.getTime(), v: opening }];
  let balance = opening;
  for (const month of monthsBetween(start, end)) {
    const f = byMonth.get(month);
    if (f) balance = f.balanceMillimes;
    const [y, m] = month.split("-").map(Number);
    const monthEnd = Date.UTC(y, m, 0, 23, 59);
    points.push({ month, t: Math.min(monthEnd, end.getTime()), v: balance });
  }
  return points;
}

/**
 * The Finances page's first tab: the treasury over the cycle (against the
 * cycle before at the same point), month by month, and how the money came in.
 */
export function FinanceOverview({
  t,
  locale,
  currency,
  cycleName,
  start,
  end,
  flows,
  methods,
  openingMillimes,
  previous,
}: {
  t: Dictionary;
  locale: Locale;
  currency: CurrencyCode;
  cycleName: string;
  start: Date;
  end: Date;
  flows: MonthFlow[];
  methods: MethodShare[];
  openingMillimes: number;
  previous: { name: string; start: Date; flows: MonthFlow[]; openingMillimes: number } | null;
}) {
  const money = (millimes: number) => formatAmount(millimes, currency);
  const curve = balanceCurve(flows, openingMillimes, start, end);
  const shift = previous ? start.getTime() - previous.start.getTime() : 0;
  const previousCurve: TrendPoint[] | undefined = previous
    ? balanceCurve(previous.flows, previous.openingMillimes, previous.start, new Date(end.getTime() - shift)).map((p) => ({ t: p.t + shift, v: p.v }))
    : undefined;
  const byMonth = new Map(flows.map((f) => [f.month, f]));
  const months = curve.slice(1).map((p) => ({ ...p, flow: byMonth.get(p.month) }));
  const balance = curve[curve.length - 1].v;
  const methodTotal = methods.reduce((n, m) => n + m.totalMillimes, 0);

  return (
    <>
      <section className="card">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4">
          <div className="flex flex-col gap-1">
            <h2 className="h-card">{t.kpiBalance}</h2>
            <p className="subtle">{previous ? interpolate(t.balanceHintCompare, { name: previous.name }) : t.balanceHint}</p>
          </div>
          <div className="flex gap-3.5">
            <span className="legend">
              <i style={{ background: "var(--chart-1)" }} />
              {cycleName}
            </span>
            {previous && (
              <span className="legend">
                <i style={{ background: "var(--chart-3)" }} />
                {previous.name}
              </span>
            )}
          </div>
        </div>
        <div className="px-5 pb-3 pt-3">
          <TrendChart
            start={start.getTime()}
            end={end.getTime()}
            main={curve.map((p) => ({ t: p.t, v: p.v }))}
            compare={previousCurve}
            zero
            ticks={months.map((m) => ({ t: Date.UTC(+m.month.slice(0, 4), +m.month.slice(5) - 1, 15), label: formatMonthShort(m.month, locale) }))}
            labels={{ main: cycleName, compare: previous ? interpolate(t.sameTimeLast, { name: previous.name }) : undefined }}
            currency={currency}
            ariaLabel={`${t.kpiBalance} : ${money(openingMillimes)} → ${money(balance)}`}
            endLabel={money(balance)}
            extraRows={months.map((m) => ({
              t: m.t,
              rows: [
                { label: t.plusIncome, value: `+${formatMoney(m.flow?.incomeMillimes ?? 0, currency)}`, tone: "pos" as const },
                { label: t.minusExpenses, value: `−${formatMoney(m.flow?.expenseMillimes ?? 0, currency)}` },
              ],
            }))}
          />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <section className="card overflow-hidden">
          <h2 className="h-card px-5 pb-2.5 pt-4">{t.flowsByMonth}</h2>
          <div>
            <table className="month-table">
              <thead>
                <tr>
                  <th>{t.monthLabel}</th>
                  <th className="text-right">{t.plusIncome}</th>
                  <th className="text-right">{t.minusExpenses}</th>
                  <th className="text-right">{t.monthEndBalance}</th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.month}>
                    <td>
                      <span className="hidden sm:inline">{formatMonth(m.month, locale)}</span>
                      <span className="sm:hidden">{formatMonthShort(m.month, locale)}</span>
                    </td>
                    <td className={`num text-right ${m.flow?.incomeMillimes ? "text-pos" : "text-muted"}`}>
                      {m.flow?.incomeMillimes ? `+${formatMoney(m.flow.incomeMillimes, currency)}` : "—"}
                    </td>
                    <td className={`num text-right ${m.flow?.expenseMillimes ? "" : "text-muted"}`}>
                      {m.flow?.expenseMillimes ? `−${formatMoney(m.flow.expenseMillimes, currency)}` : "—"}
                    </td>
                    <td className={`num text-right font-semibold ${m.v < 0 ? "text-neg" : ""}`}>{formatMoney(m.v, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card card-pad flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="h-card">{t.byMethod}</h2>
            <span className="num subtle">{money(methodTotal)}</span>
          </div>
          {methods.length === 0 ? (
            <p className="text-sm text-muted">{t.noPaymentsText}</p>
          ) : (
            <>
              <div className="flex h-2 gap-0.5 overflow-hidden rounded-full">
                {methods.map((m, i) => (
                  <span
                    key={m.method}
                    style={{ width: `${methodTotal ? (m.totalMillimes / methodTotal) * 100 : 0}%`, background: METHOD_COLOR[i % 3] }}
                  />
                ))}
              </div>
              <ul className="flex flex-col gap-3">
                {methods.map((m, i) => (
                  <li key={m.method} className="flex items-center gap-2.5 text-[13.5px]">
                    <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: METHOD_COLOR[i % 3] }} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{t[`method${m.method}`]}</span>
                      <span className="text-xs text-muted">{interpolate(t.paymentsCount, { count: m.count })}</span>
                    </span>
                    <span className="num text-right">
                      <span className="block font-medium">{money(m.totalMillimes)}</span>
                      <span className="text-xs text-muted">{percent(m.totalMillimes, methodTotal)} %</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
    </>
  );
}
