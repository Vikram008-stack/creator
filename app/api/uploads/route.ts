import { after } from "next/server";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { handleUpload } from "@/services/uploads/upload-service";
import { listUploads } from "@/services/dashboard/queries";
import { runAll } from "@/lib/jobs/runner";
import { MAX_FILE_BYTES } from "@/lib/validation/workbook";

export const runtime = "nodejs";
export const maxDuration = 60;

export const GET = api(async ({ db, scope }) => ({ uploads: await listUploads(db, scope) }));

/** Upload & launch: validate everything; valid files start outreach automatically. */
export const POST = api(
  async ({ req, db, session }) => {
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Attach the .xlsx workbook as 'file'");
    if (file.size > MAX_FILE_BYTES + 1024) throw new HttpError(413, `File exceeds the ${MAX_FILE_BYTES / 1048576} MB limit`);
    const data = new Uint8Array(await file.arrayBuffer());
    const outcome = await handleUpload(db, { fileName: file.name || "upload.xlsx", data, uploadedBy: session.email });
    after(async () => {
      await runAll(db).catch((e) => console.error("post-upload run failed", e));
    });
    return outcome;
  },
  { perMinute: 20 },
);
