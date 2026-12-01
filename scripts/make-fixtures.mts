/** Writes sample workbooks to tests/fixtures (valid demo roster + one file per failure type). */
import fs from "node:fs";
import path from "node:path";
import { buildDemoWorkbook, buildWorkbook } from "../lib/demo/workbook";

const dir = path.join(process.cwd(), "tests", "fixtures");
fs.mkdirSync(dir, { recursive: true });
const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
const c = (id: string, extra: Record<string, unknown> = {}) => ({ creator_id: id, name: `Creator ${id}`, email: `${id.toLowerCase()}@creators.example`, niche: "Skincare", standard_fee: 10000, max_fee: 14000, ...extra });
const i = (inv: string, cid: string, extra: Record<string, unknown> = {}) => ({ invite_id: inv, creator_id: cid, campaign: "Glow Serum Launch", deliverables: "1 Reel and 2 Stories", post_deadline: future, manager_email: "manager@glowleaf.test", ...extra });

const files: Record<string, Promise<Uint8Array>> = {
  "valid-demo-roster.xlsx": buildDemoWorkbook(901, "manager@glowleaf.test", future),
  "invalid-multiple-errors.xlsx": buildWorkbook({ creators: [c("C001", { email: "" }), c("C002", { standard_fee: 20000, max_fee: 15000 })], invitations: [i("INV-801", "C001", { manager_email: "" }), i("INV-802", "C404")] }),
  "invalid-missing-sheet.xlsx": buildWorkbook({ creators: [c("C001")] }),
  "invalid-headers-only.xlsx": buildWorkbook({ creators: [], invitations: [] }),
};
for (const [name, p] of Object.entries(files)) {
  fs.writeFileSync(path.join(dir, name), await p);
  console.log("wrote", name);
}
