/**
 * Money helpers. All business arithmetic uses integer paise (1 INR = 100 paise),
 * so budget comparisons never touch floating point. The database stores numeric(14,2).
 */
export type Paise = number;

const MONEY_RE = /^-?\d+(\.\d{1,2})?$/;

/** Parse a decimal INR string/number into integer paise. Throws on anything non-exact. */
export function toPaise(value: string | number | bigint): Paise {
  if (typeof value === "bigint") return Number(value) * 100;
  const s = typeof value === "number" ? numberToPlainString(value) : value.trim().replace(/,/g, "");
  if (!MONEY_RE.test(s)) throw new Error(`Not a valid INR amount: ${String(value)}`);
  const neg = s.startsWith("-");
  const [whole, frac = ""] = (neg ? s.slice(1) : s).split(".");
  const paise = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(paise)) throw new Error(`INR amount out of range: ${String(value)}`);
  return neg ? -paise : paise;
}

export function toPaiseOrNull(value: string | number | null | undefined): Paise | null {
  if (value === null || value === undefined || value === "") return null;
  return toPaise(value);
}

function numberToPlainString(n: number): string {
  if (!Number.isFinite(n)) throw new Error("Not a finite number");
  // Excel numbers like 10000 or 12500.5; round to 2dp via string to avoid binary artefacts.
  const fixed = n.toFixed(2);
  return fixed.replace(/\.00$/, "");
}

/** Integer paise -> decimal string for SQL numeric parameters. */
export function toDecimal(p: Paise): string {
  const neg = p < 0;
  const a = Math.abs(p);
  const s = `${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}`;
  return neg ? `-${s}` : s;
}

export function toDecimalOrNull(p: Paise | null | undefined): string | null {
  return p === null || p === undefined ? null : toDecimal(p);
}

/** Plain rupee figure used in summary lines: 12000 or 12000.50 */
export function plainRupees(p: Paise): string {
  return p % 100 === 0 ? String(p / 100) : toDecimal(p);
}

/** Display form: ₹12,000 */
export function formatINR(p: Paise | null | undefined): string {
  if (p === null || p === undefined) return "-";
  const rupees = Math.floor(Math.abs(p) / 100);
  const paise = Math.abs(p) % 100;
  const grouped = indianGrouping(rupees);
  return `${p < 0 ? "-" : ""}₹${grouped}${paise ? "." + String(paise).padStart(2, "0") : ""}`;
}

function indianGrouping(n: number): string {
  const s = String(n);
  if (s.length <= 3) return s;
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

export const sumPaise = (xs: Array<Paise | null | undefined>): Paise => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
