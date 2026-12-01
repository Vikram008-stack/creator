import fs from "node:fs";
import { test, type Page } from "@playwright/test";

/** Captioned product walkthrough, recorded as video. Not part of the regular test suite. */

async function caption(page: Page, title: string, sub = "") {
  await page.evaluate(
    ([t, s]) => {
      document.getElementById("demo-caption")?.remove();
      const el = document.createElement("div");
      el.id = "demo-caption";
      el.setAttribute("style", "position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:99999;pointer-events:none;max-width:980px;background:rgba(28,40,70,.94);color:#fff;border-radius:14px;padding:14px 22px;font:600 19px/1.35 'Segoe UI',Arial,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.35);text-align:center");
      el.innerHTML = `${t}${s ? `<div style="font:400 14.5px/1.4 'Segoe UI',Arial,sans-serif;color:#cdd6ea;margin-top:5px">${s}</div>` : ""}`;
      document.body.appendChild(el);
    },
    [title, sub],
  );
}
// Each "pause" captures one captioned frame; scripts/make-demo-video.mjs turns the frames into a video,
// holding every frame for about as long as the pause would have lasted.
const FRAMES = "test-results/demo-frames";
fs.rmSync(FRAMES, { recursive: true, force: true });
fs.mkdirSync(FRAMES, { recursive: true });
const manifest: Array<{ file: string; seconds: number }> = [];
async function pause(page: Page, ms = 2600) {
  await page.waitForTimeout(450);
  const file = `${FRAMES}/${String(manifest.length + 1).padStart(3, "0")}.jpg`;
  await page.screenshot({ path: file, type: "jpeg", quality: 85 });
  manifest.push({ file, seconds: Math.max(1.6, (ms / 1000) * 1.2) });
  fs.writeFileSync(`${FRAMES}/manifest.json`, JSON.stringify(manifest, null, 1));
}
/** page.goto that survives a transient network change (Wi-Fi switch). */
async function go(page: Page, url: string) {
  for (let i = 0; ; i += 1) {
    try {
      await page.goto(url, { timeout: 120_000 });
      return;
    } catch (e) {
      if (i >= 3) throw e;
      await page.waitForTimeout(1500);
    }
  }
}
async function scrollTo(page: Page, y: number) {
  await page.evaluate((top) => window.scrollTo({ top, behavior: "smooth" }), y);
  await pause(page, 1400);
}

test("Glowleaf demo walkthrough", async ({ page }) => {
  // 1. Overview
  await go(page, "/dashboard");
  await caption(page, "Glowleaf Creator Deal Dashboard", "Excel roster in → creator outreach by email → Gemini reads replies → fixed rules negotiate → manager approves");
  await pause(page, 4200);

  // 2. Invalid upload: every problem listed, nothing sent
  await go(page, "/dashboard?upload=roster");
  await page.setInputFiles('input[type="file"]', "public/samples/glowleaf-sample-roster-invalid.xlsx");
  await page.getByText(/problem/i).first().waitFor({ timeout: 120_000 }).catch(() => undefined);
  await caption(page, "Step 1 · Upload the roster: 24 file checks", "An invalid file is rejected with every problem listed (and emailed); no creator is contacted");
  await pause(page, 4500);

  // 3. Valid upload launches outreach
  await go(page, "/dashboard?upload=roster");
  await page.setInputFiles('input[type="file"]', "public/samples/glowleaf-sample-roster.xlsx");
  await page.getByText("All checks passed.").waitFor({ timeout: 120_000 });
  await caption(page, "A valid roster passes all checks", "Creators + Invitations sheets · standard fee, max fee, deliverables, deadline and manager_email per invite");
  await pause(page, 3200);
  await page.getByRole("button", { name: /Upload & launch outreach/ }).click();
  await page.getByText(/Outreach launched for 12 invitations/).waitFor({ timeout: 180_000 });
  await caption(page, "Outreach launched for 12 creators", "Each invite goes out at the standard fee; every subject starts with the invite ID, e.g. [INV-101]");
  await pause(page, 3500);

  // 4. Manager approval on
  await page.request.post("/api/settings/approval", { data: { on: true } });
  await go(page, "/settings");
  await page.getByText("Manager approves every decision").scrollIntoViewIfNeeded();
  await caption(page, "Manager approval is ON", "Replies are classified, but nothing is sent to a creator until the manager approves");
  await pause(page, 3800);

  // 5. Creator replies arrive (uploaded here; in live mode they are read from the Gmail inbox)
  await go(page, "/escalations?upload=replies");
  await page.setInputFiles('input[aria-label="Choose replies workbook"]', "public/samples/glowleaf-sample-creator-replies.xlsx");
  await caption(page, "Step 2 · Creator replies come in", "Live: read from the manager's Gmail inbox · here: 15 sample replies through the same pipeline");
  await pause(page, 3200);
  await page.getByRole("button", { name: /Deliver 15 replies/ }).click();
  await page.getByText("All replies delivered.").waitFor({ timeout: 120_000 });
  await caption(page, "Gemini reads each reply · deterministic rules classify it", "Confirm · counteroffer at max (once) · clarify (once) · decline · opt-out · escalate. No fee above the maximum, ever");
  await scrollTo(page, 420);
  await pause(page, 2600);
  const preview = page.locator(".mail-preview summary").first();
  if (await preview.isVisible().catch(() => false)) {
    await preview.click();
    await caption(page, "Every decision shows its reason and a preview of the exact email", "Who gets it, the subject and the full text: approved emails are sent exactly as previewed");
    await pause(page, 4500);
  }

  // 6. Approval list
  await go(page, "/escalations?view=approvals");
  await caption(page, "Step 3 · Decisions awaiting the manager's approval", "One approval email lists them all; reply YES (approve all), YES INV-…, or NO INV-…");
  await pause(page, 4000);
  const emailList = page.getByRole("button", { name: /Email list to manager/ });
  if (await emailList.isEnabled().catch(() => false)) {
    await emailList.click();
    await pause(page, 2200);
  }
  await page.getByRole("button", { name: /^Approve all$/ }).click();
  await caption(page, "Manager approves → emails go out exactly as previewed", "Deals move to Confirmed or the next negotiation step; the manager gets a receipt");
  await pause(page, 4200);

  // 7. Escalations: YES / NO
  await go(page, "/escalations?view=open");
  await caption(page, "Step 4 · Escalations go straight to the manager's email", "Extra terms (exclusivity, usage rights, GST…) are never agreed automatically; recorded here as well");
  await pause(page, 3800);
  const decide = page.getByRole("link", { name: "Decide" }).first();
  if (await decide.isVisible().catch(() => false)) {
    await decide.click();
    await page.getByText("Creator asked for:").waitFor({ timeout: 20_000 });
    await page.locator("#decide").scrollIntoViewIfNeeded();
    await caption(page, "Manager answers YES or NO (by email reply or here)", "YES approves exactly what the creator asked for, still capped at the approved maximum fee");
    await pause(page, 3800);
    await page.getByRole("button", { name: /Yes, approve/ }).click();
    await page.getByRole("button", { name: "Confirm" }).click();
    await page.getByText(/Resolved: Approved|APPROVED/).first().waitFor({ timeout: 20_000 }).catch(() => undefined);
    await pause(page, 3000);
  }

  // 8. Board, invitations, budget, activity
  await go(page, "/board");
  await caption(page, "Deal board: where every deal stands", "Outreach · Negotiating · Needs a decision · Deal locked");
  await pause(page, 3800);
  await go(page, "/invitations");
  await caption(page, "Invitations: standard, maximum, requested, offered and confirmed fee per creator", "Status pinned on the right with its reason");
  await pause(page, 3800);
  await go(page, "/budgets");
  await caption(page, "Budget: every confirmed fee within its approved maximum", "Standard allocation, approved maximum, confirmed spend, savings and compliance per campaign");
  await pause(page, 3800);

  // 9. Deadline → summary
  await page.request.post("/api/test/clock", { data: { action: "advance", minutes: 61 } });
  await page.request.post("/api/test/clock", { data: { action: "advance", minutes: 61 } });
  const up = (await (await page.request.get("/api/uploads")).json()).uploads[0];
  await go(page, `/uploads/${up.id}`);
  await page.getByText("Creator outreach summary").first().scrollIntoViewIfNeeded().catch(() => undefined);
  await caption(page, "Step 5 · Two hours later: every invite accounted for", "One 'Creator outreach summary' email per upload: INV-101 | CONFIRMED | 12000 …");
  await pause(page, 4800);

  await go(page, "/activity");
  await caption(page, "Activity: every action is audited", "AI readings, rule decisions, approvals, emails sent, escalations, opt-outs");
  await pause(page, 3500);

  await go(page, "/dashboard");
  await caption(page, "Live at glowleaf-creator-deals.vercel.app", "Gmail OAuth sending · Supabase · Gemini · 250+ automated tests · Reset data on Overview");
  await pause(page, 4500);
});
