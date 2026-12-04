import type { MetricUsage } from "@/lib/api";

const fmt = (n: number, unit: "count" | "minutes") =>
  unit === "minutes" ? `${Math.floor(n / 60).toLocaleString("en-US")} min` : n.toLocaleString("en-US");

export function Meter({ label, usage, unit }: { label: string; usage?: MetricUsage; unit: "count" | "minutes" }) {
  const limit = usage?.limit;
  const used = usage?.used ?? 0;
  const off = limit === 0;
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const period = usage?.period === "month" ? "this month" : "today";
  return (
    <div className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted">{period}</p>
      </div>
      {off ? (
        <p className="mt-3 text-sm text-muted">Not in your plan</p>
      ) : (
        <>
          <p className="mt-2 text-2xl font-semibold tabular-nums">
            {fmt(used, unit)}
            <span className="text-base font-normal text-muted">
              {" "}
              / {limit === null || limit === undefined ? "unlimited" : fmt(limit, unit)}
            </span>
          </p>
          {limit ? (
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-brand-soft" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
              <div className={`h-full rounded-full ${pct >= 90 ? "bg-danger" : "bg-brand"}`} style={{ width: `${pct}%` }} />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
