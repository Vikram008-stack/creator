import { z } from "zod";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { resetAllData } from "@/services/admin/reset-service";

const Body = z.object({ confirm: z.literal("RESET"), clearOptOuts: z.boolean().optional() });

/** Delete all campaign data (admin only; the caller must type RESET). */
export const POST = api(
  async ({ req, db, scope }) => {
    if (!scope.admin) throw new HttpError(403, "Only an admin can reset data");
    const p = Body.safeParse(await req.json().catch(() => null));
    if (!p.success) throw new HttpError(400, "Type RESET to confirm");
    return resetAllData(db, scope.email, { clearOptOuts: p.data.clearOptOuts });
  },
  { perMinute: 3 },
);
