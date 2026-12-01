"use client";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/**
 * Dashboard charts. Palette validated with the dataviz validator (light surface):
 * #c4007f (magenta), #6f3bc4 (violet), #2f8f6b (green) — all checks pass.
 * Status charts use the status family colors and always carry text labels.
 */
const INK = "#5d4866";
const MUTED = "#a594ae";
const GRID = "#f1eaf5";
const MAGENTA = "#c4007f";
const VIOLET = "#6f3bc4";
const GREEN = "#2f8f6b";
const TRACK = "#e6dcec";

const STATUS_COLOR: Record<string, string> = {
  CONFIRMED: GREEN,
  NEGOTIATING: VIOLET,
  AWAITING_CLARIFICATION: VIOLET,
  ESCALATED: "#b07a1f",
  AWAITING_REPLY: "#8a8098",
  REMINDER_SENT: "#8a8098",
  OUTREACH_QUEUED: "#8a8098",
  DECLINED: "#b5495e",
  NO_RESPONSE: "#b5495e",
};
const STATUS_TEXT: Record<string, string> = {
  CONFIRMED: "Confirmed", NEGOTIATING: "Negotiating", AWAITING_CLARIFICATION: "Clarifying", ESCALATED: "Escalated", AWAITING_REPLY: "Awaiting reply",
  REMINDER_SENT: "Reminder sent", OUTREACH_QUEUED: "Queued", DECLINED: "Declined", NO_RESPONSE: "No response",
};

const tooltipStyle = { fontSize: 11, borderRadius: 8, border: "1px solid #ead9ed", boxShadow: "0 6px 20px #35004315" };
const inr = (paise: number) => `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;

export function StatusChart({ data }: { data: Array<{ status: string; count: number }> }) {
  if (!data.length) return <p className="empty-state tiny">No invitations yet.</p>;
  const rows = data.map((d) => ({ ...d, label: STATUS_TEXT[d.status] ?? d.status }));
  return (
    <div className="chart-box" role="img" aria-label={`Invitation status: ${rows.map((r) => `${r.label} ${r.count}`).join(", ")}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 28, top: 4, bottom: 4 }} barCategoryGap={6}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis type="number" allowDecimals={false} tick={{ fontSize: 9, fill: MUTED }} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="label" width={92} tick={{ fontSize: 10, fill: INK }} axisLine={false} tickLine={false} />
          <Tooltip cursor={{ fill: "#faf5fc" }} contentStyle={tooltipStyle} formatter={(v) => [String(v), "Invitations"]} />
          <Bar dataKey="count" radius={[0, 4, 4, 0]} maxBarSize={16}>
            {rows.map((r) => <Cell key={r.status} fill={STATUS_COLOR[r.status] ?? "#8a8098"} />)}
            <LabelList dataKey="count" position="right" style={{ fontSize: 10, fill: INK }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function FunnelChart({ data }: { data: Array<{ stage: string; value: number }> }) {
  return (
    <div className="chart-box" role="img" aria-label={`Conversion funnel: ${data.map((d) => `${d.stage} ${d.value}`).join(", ")}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 28, top: 4, bottom: 4 }} barCategoryGap={10}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis type="number" allowDecimals={false} tick={{ fontSize: 9, fill: MUTED }} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="stage" width={78} tick={{ fontSize: 10, fill: INK }} axisLine={false} tickLine={false} />
          <Tooltip cursor={{ fill: "#faf5fc" }} contentStyle={tooltipStyle} formatter={(v) => [String(v), "Invitations"]} />
          <Bar dataKey="value" fill={MAGENTA} radius={[0, 4, 4, 0]} maxBarSize={18}>
            <LabelList dataKey="value" position="right" style={{ fontSize: 10, fill: INK }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BudgetChart({ data }: { data: Array<{ name: string; confirmed: number; outstanding: number; remaining: number }> }) {
  if (!data.length) return <p className="empty-state tiny">No campaigns yet.</p>;
  return (
    <div className="chart-box" role="img" aria-label={`Budget utilisation by campaign: ${data.map((d) => `${d.name} confirmed ${inr(d.confirmed)} of ${inr(d.confirmed + d.remaining)}`).join("; ")}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }} barCategoryGap={12}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis type="number" tickFormatter={inr} tick={{ fontSize: 9, fill: MUTED }} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 10, fill: INK }} axisLine={false} tickLine={false} />
          <Tooltip cursor={{ fill: "#faf5fc" }} contentStyle={tooltipStyle} formatter={(v, n) => [inr(Number(v)), String(n)]} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 10, color: INK }} />
          <Bar dataKey="confirmed" name="Confirmed spend" stackId="b" fill={MAGENTA} stroke="#fff" strokeWidth={2} maxBarSize={18} />
          <Bar dataKey="outstanding" name="Outstanding offers" stackId="b" fill={VIOLET} stroke="#fff" strokeWidth={2} maxBarSize={18} />
          <Bar dataKey="remaining" name="Unused approved allocation" stackId="b" fill={TRACK} stroke="#fff" strokeWidth={2} radius={[0, 4, 4, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DeliverableChart({ s }: { s: { pending: number; partial: number; submitted: number; verified: number; overdue: number } }) {
  const rows = [
    { label: "Verified", value: s.verified, color: GREEN },
    { label: "Submitted", value: s.submitted, color: VIOLET },
    { label: "Partial", value: s.partial, color: "#b07a1f" },
    { label: "Pending", value: s.pending, color: "#8a8098" },
    { label: "Overdue", value: s.overdue, color: "#b5495e" },
  ];
  const total = rows.reduce((a, r) => a + r.value, 0);
  if (!total) return <p className="empty-state tiny">Deliverables appear once a deal is confirmed.</p>;
  return (
    <div className="chart-box" role="img" aria-label={`Deliverables: ${rows.map((r) => `${r.label} ${r.value}`).join(", ")}`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ left: 0, right: 8, top: 18, bottom: 4 }} barCategoryGap={14}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: INK }} axisLine={false} tickLine={false} />
          <YAxis allowDecimals={false} width={24} tick={{ fontSize: 9, fill: MUTED }} axisLine={false} tickLine={false} />
          <Tooltip cursor={{ fill: "#faf5fc" }} contentStyle={tooltipStyle} formatter={(v) => [String(v), "Items"]} />
          <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={28}>
            {rows.map((r) => <Cell key={r.label} fill={r.color} />)}
            <LabelList dataKey="value" position="top" style={{ fontSize: 10, fill: INK }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
