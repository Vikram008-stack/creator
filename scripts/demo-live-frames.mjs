/** Read-only captioned screenshots of the live app, appended to the demo frames. */
import fs from "node:fs";
import { chromium } from "playwright";

const BASE = "https://glowleaf-creator-deals.vercel.app";
const dir = "test-results/demo-frames";
const manifest = JSON.parse(fs.readFileSync(`${dir}/manifest.json`, "utf8"));
const shots = [
  ["/escalations?view=approvals", "Decisions awaiting the manager's approval", "Classification, reason and a preview of the exact email; nothing is sent until the manager says YES", 6],
  ["/escalations?view=open", "Escalations go straight to the manager's email", "Extra terms are never agreed automatically; the manager replies YES or NO (or decides here)", 5],
  ["/board", "Deal board: where every deal stands", "Outreach · Negotiating · Needs a decision · Deal locked", 5],
  ["/invitations", "Invitations: standard, maximum, requested, offered and confirmed fee", "Status pinned on the right with its reason", 5],
  ["/budgets", "Budget: every fee within its approved maximum", "Allocation, confirmed spend, savings and compliance per campaign", 5],
  ["/activity", "Activity: every action is audited", "AI readings, rule decisions, approvals, emails, escalations, opt-outs", 4],
  ["/dashboard", "Live at glowleaf-creator-deals.vercel.app", "Gmail OAuth sending · Supabase · Gemini · 250+ automated tests · github.com/Vikram008-stack/creator", 6],
];
const b = await chromium.launch({ channel: "chrome" });
const page = await b.newPage({ viewport: { width: 1280, height: 800 } });
for (const [url, t, s, sec] of shots) {
  await page.goto(BASE + url, { waitUntil: "networkidle", timeout: 60_000 }).catch(() => undefined);
  if (url.includes("view=open")) {
    const d = page.getByRole("link", { name: "Decide" }).first();
    if (await d.isVisible().catch(() => false)) {
      await d.click();
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await page.locator("#decide").scrollIntoViewIfNeeded().catch(() => undefined);
    }
  }
  await page.evaluate(([t, s]) => {
    const el = document.createElement("div");
    el.setAttribute("style", "position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:99999;pointer-events:none;max-width:980px;background:rgba(28,40,70,.94);color:#fff;border-radius:14px;padding:14px 22px;font:600 19px/1.35 'Segoe UI',Arial,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.35);text-align:center");
    el.innerHTML = `${t}<div style="font:400 14.5px/1.4 'Segoe UI',Arial,sans-serif;color:#cdd6ea;margin-top:5px">${s}</div>`;
    document.body.appendChild(el);
  }, [t, s]);
  await page.waitForTimeout(400);
  const file = `${dir}/${String(manifest.length + 1).padStart(3, "0")}.jpg`;
  await page.screenshot({ path: file, type: "jpeg", quality: 85 });
  manifest.push({ file, seconds: sec });
  console.log("shot", url);
}
fs.writeFileSync(`${dir}/manifest.json`, JSON.stringify(manifest, null, 1));
await b.close();
