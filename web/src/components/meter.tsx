import type { MetricUsage } from "@/lib/api";

const fmt = (value: number, unit: "count" | "minutes") =>
  unit === "minutes"
    ? `${Math.floor(value / 60).toLocaleString("en-US")} min`
    : value.toLocaleString("en-US");

export function Meter({
  label,
  usage,
  unit,
}: {
  label: string;
  usage?: MetricUsage;
  unit: "count" | "minutes";
}) {
  const used = usage?.used ?? 0;
  const period = usage?.period === "month" ? "this month" : "today";
  return (
    <div className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted">{period}</p>
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{fmt(used, unit)}</p>
    </div>
  );
}
