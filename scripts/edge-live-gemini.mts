/**
 * Runs the 40-row tough set through the full pipeline with LIVE Gemini reading every reply
 * (in-memory database, mock email, no real emails). Writes test-results/edge-live-gemini.json.
 * Usage: APP_MODE=test PGLITE_MEMORY=1 AI_PROVIDER=gemini AI_WRITE_EMAILS=false \
 *        npx tsx --conditions=react-server --env-file=.env.local scripts/edge-live-gemini.mts
 */
import fs from "node:fs";
import { getDb } from "../lib/db";
import { runAll } from "../lib/jobs/runner";
import { buildWorkbook } from "../lib/demo/workbook";
import { EDGE_CASES, edgeCreators, edgeInvitations, edgeReplyRows } from "../lib/demo/edge-data";
import { handleUpload } from "../services/uploads/upload-service";
import { advanceClock, simulateCreatorReply } from "../services/simulation/simulation-service";

const db = await getDb();
const up = await handleUpload(db, { fileName: "glowleaf-40-roster.xlsx", data: await buildWorkbook({ creators: edgeCreators(), invitations: edgeInvitations() }), uploadedBy: "manager@glowleaf.test" });
if (up.status !== "LAUNCHED") throw new Error(`upload ${up.status}`);
await runAll(db);
const rows = edgeReplyRows();
let i = 0;
for (const r of rows) {
  i += 1;
  const inv = (await db.query("select id from invitations where external_invite_id = $1", [r.invite_id])).rows[0];
  const t = Date.now();
  const out = await simulateCreatorReply(db, { invitationId: inv.id as string, text: r.reply_text, from: r.from_email || undefined });
  console.log(`${i}/${rows.length} ${r.invite_id} → ${out.result} (${Date.now() - t} ms)`);
  await new Promise((res) => setTimeout(res, Math.max(0, 4500 - (Date.now() - t)))); // stay under the free-tier rate limit
}
for (let k = 0; k < 4; k += 1) await advanceClock(db, 3, "eval"); // retries of rate-limited replies (2/4/8 min backoff)
await advanceClock(db, 61, "eval");
await advanceClock(db, 60, "eval");
const final = Object.fromEntries((await db.query("select external_invite_id as id, status, status_reason, confirmed_fee from invitations")).rows.map((r) => [r.id, r]));
const results = EDGE_CASES.map((c) => {
  const f = final[`INV-${c.n}`];
  const pass = f.status === c.expectedStatus && (c.expectedFee === undefined || Number(f.confirmed_fee) === c.expectedFee);
  return { invite: `INV-${c.n}`, level: c.level, scenario: c.scenario, expected: `${c.expectedStatus}${c.expectedFee ? ` ${c.expectedFee}` : ""}`, actual: `${f.status}${f.status_reason ? `/${f.status_reason}` : ""}${f.confirmed_fee ? ` ${Number(f.confirmed_fee)}` : ""}`, pass };
});
fs.mkdirSync("test-results", { recursive: true });
fs.writeFileSync("test-results/edge-live-gemini.json", JSON.stringify(results, null, 2));
const byLevel = ["1 Easy", "2 Medium", "3 Hard", "4 Extreme"].map((l) => `${l}: ${results.filter((r) => r.level === l && r.pass).length}/10`);
console.log(`\nLIVE GEMINI: ${results.filter((r) => r.pass).length}/40 as expected · ${byLevel.join(" · ")}`);
for (const r of results.filter((x) => !x.pass)) console.log(`MISS ${r.invite} [${r.level}] ${r.scenario}: expected ${r.expected}, got ${r.actual}`);
process.exit(0);
