import type { Queryable } from "./db/types";
import { env } from "./env";

/**
 * Controllable clock. In test mode the manager (or a test) can move time forward
 * (app_settings.clock_offset_minutes) to exercise reminder and deadline jobs.
 * Live mode always uses the real clock.
 */
export async function now(q: Queryable): Promise<Date> {
  const real = new Date();
  if (env().APP_MODE !== "test") return real;
  const r = await q.query<{ clock_offset_minutes: number }>("select clock_offset_minutes from app_settings where id = 1");
  const offset = Number(r.rows[0]?.clock_offset_minutes ?? 0);
  return new Date(real.getTime() + offset * 60_000);
}

export const addMinutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

/** End of the posting-deadline day in India (23:59:59 IST). */
export function endOfDayIST(date: string): Date {
  return new Date(`${date}T23:59:59+05:30`);
}

export function todayIST(d: Date): string {
  return new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
