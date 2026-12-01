import { z } from "zod";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { testToolsEnabled } from "@/lib/env";
import { aiTestControl } from "@/lib/gemini";
import { mockEmailControl } from "@/lib/resend/provider";

const Body = z.object({ malformedAi: z.number().int().min(0).max(10).optional(), failSends: z.number().int().min(0).max(10).optional(), writerInjectAmount: z.number().int().min(0).max(1_000_000).nullable().optional() });

/** TEST MODE ONLY: fault injection for malformed AI output, Resend outages and unsafe AI drafts. */
export const POST = api(async ({ req }) => {
  if (!testToolsEnabled()) throw new HttpError(404, "Not available");
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) throw new HttpError(400, "Invalid flags");
  if (b.data.malformedAi !== undefined) aiTestControl.malformedResponses = b.data.malformedAi;
  if (b.data.failSends !== undefined) mockEmailControl.failNext = b.data.failSends;
  if (b.data.writerInjectAmount !== undefined) aiTestControl.writerInjectAmount = b.data.writerInjectAmount;
  return { malformedAi: aiTestControl.malformedResponses, failSends: mockEmailControl.failNext, writerInjectAmount: aiTestControl.writerInjectAmount };
});
