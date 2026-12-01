import { z } from "zod";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { getSettings, updateTiming } from "@/lib/settings";
import { audit } from "@/lib/audit";

const Body = z.object({ reminderIntervalMinutes: z.number().int().min(1).max(10080), resolutionTimeoutMinutes: z.number().int().min(2).max(20160) });

export const GET = api(async ({ db }) => ({ settings: await getSettings(db) }));

export const POST = api(async ({ req, db, scope }) => {
  if (!scope.admin) throw new HttpError(403, "Only an admin can change timing settings");
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) throw new HttpError(400, "Invalid timing values");
  const before = await getSettings(db);
  try {
    await updateTiming(db, p.data.reminderIntervalMinutes, p.data.resolutionTimeoutMinutes);
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
  await audit(db, { actorType: "MANAGER", actor: scope.email, action: "SETTINGS_UPDATED", previousValue: { reminder: before.reminderIntervalMinutes, resolution: before.resolutionTimeoutMinutes }, newValue: p.data, reason: "Applies to uploads made after this change" });
  return { settings: await getSettings(db) };
});
