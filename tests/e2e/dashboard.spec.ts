import { expect, test, type Page } from "@playwright/test";
import { buildWorkbook, buildDemoWorkbook } from "../../lib/demo/workbook";

const future = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

async function signIn(page: Page) {
  await page.goto("/login");
  await expect(page.getByText("TEST MODE.")).toBeVisible();
  await page.getByRole("button", { name: /Continue as demo manager/ }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test("redirects unauthenticated users to sign in", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
  const api = await page.request.get("/api/invitations");
  expect(api.status()).toBe(401);
});

test("invalid workbook shows every error, cannot launch, and contacts no creator", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard?upload=roster");
  const bad = await buildWorkbook({
    creators: [{ creator_id: "C001", name: "A", email: "", niche: "Skincare", standard_fee: 20000, max_fee: 10000 }],
    invitations: [{ invite_id: "INV-001", creator_id: "C404", campaign: "X", deliverables: "1 Reel", post_deadline: future, manager_email: "" }],
  });
  await page.setInputFiles('input[type="file"]', { name: "bad.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(bad) });
  await expect(page.getByText(/problems? found — no creator will be contacted/)).toBeVisible();
  for (const code of ["MISSING_CREATOR_EMAIL", "INVALID_FEE_RANGE", "CREATOR_NOT_FOUND", "MISSING_MANAGER_EMAIL"]) await expect(page.getByText(code).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Upload & launch/ })).toHaveCount(0);
});

test("valid upload launches outreach; demo replies flow to the board, escalations and summary", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard?upload=roster");
  const good = await buildDemoWorkbook(1, "manager@glowleaf.test", future);
  await page.setInputFiles('input[type="file"]', { name: "demo.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(good) });
  await expect(page.getByText("All checks passed.")).toBeVisible();
  await expect(page.getByText("Creator preview")).toBeVisible();
  await page.getByRole("button", { name: /Upload & launch outreach/ }).click();
  await expect(page.getByText(/Outreach launched for 8 invitations/)).toBeVisible();

  // Play scripted replies through the real webhook pipeline (test lab API).
  const invs = (await (await page.request.get("/api/invitations")).json()).invitations as Array<{ id: string; inviteId: string }>;
  const id = (n: string) => invs.find((i) => i.inviteId === n)!.id;
  const say = (n: string, text: string) => page.request.post("/api/test/simulate-reply", { data: { invitationId: id(n), text } });
  await say("INV-001", "Yes, that works for me!");
  await say("INV-005", "I can do it, but I need a 3-month exclusivity clause.");
  await say("INV-008", "Please stop emailing me.");

  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: /Good (morning|afternoon|evening), Demo/ })).toBeVisible();
  await page.goto("/board"); // the deal board lives on Deal funnel
  await expect(page.locator(".deal-lane").filter({ hasText: "Deal locked" }).getByText("Ananya Rao")).toBeVisible();
  await expect(page.locator(".deal-lane").filter({ hasText: "Needs a decision" }).getByText("Sara Khan")).toBeVisible();

  await page.goto("/escalations?view=open");
  const row = page.locator("tr").filter({ hasText: "INV-005" });
  await expect(row.getByText("Sara Khan")).toBeVisible();
  await expect(row.getByText(/Mail sent to manager|Sending to manager/)).toBeVisible();
  await row.getByRole("link", { name: "View" }).click();
  await expect(page.getByText(/Waiting for the manager.s reply/)).toBeVisible();
  // The manager decides only by replying to the ESCALATION email: YES.
  const escId = (await (await page.request.get("/api/escalations")).json()).escalations.find((e: { external_invite_id: string }) => e.external_invite_id === "INV-005").id;
  await page.request.post("/api/test/simulate-reply", { data: { escalationId: escId, text: "YES" } });
  await page.goto("/escalations?view=resolved");
  await expect(page.locator("tr").filter({ hasText: "INV-005" }).getByText(/Approved/).first()).toBeVisible();

  // Move the test clock past the deadline: everything is accounted for and one summary exists.
  await page.request.post("/api/test/clock", { data: { action: "advance", minutes: 61 } });
  await page.request.post("/api/test/clock", { data: { action: "advance", minutes: 61 } });
  const up = (await (await page.request.get("/api/uploads")).json()).uploads[0];
  await page.goto(`/uploads/${up.id}`);
  await expect(page.getByText("Creator outreach summary (snapshot as sent)")).toBeVisible();
  await expect(page.locator("pre").first()).toContainText("INV-001 | CONFIRMED | 10000");
  await expect(page.locator("pre").first()).toContainText("INV-005 | ESCALATED | -");
  await expect(page.locator("pre").first()).toContainText("INV-008 | DECLINED | -");
  await expect(page.locator("pre").first()).toContainText("INV-002 | NO_RESPONSE | -");
});

test("sample roster + sample creator replies via the upload pop-ups create escalations", async ({ page }) => {
  await signIn(page);
  await page.goto("/dashboard?upload=roster");
  await page.setInputFiles('input[type="file"]', "public/samples/glowleaf-sample-roster.xlsx");
  await expect(page.getByText("All checks passed.")).toBeVisible();
  await page.getByRole("button", { name: /Upload & launch outreach/ }).click();
  await expect(page.getByText(/Outreach launched for 12 invitations/)).toBeVisible();
  await page.goto("/escalations?upload=replies");
  await page.setInputFiles('input[aria-label="Choose replies workbook"]', "public/samples/glowleaf-sample-creator-replies.xlsx");
  await expect(page.getByText(/All 15 replies delivered/)).toBeVisible({ timeout: 90_000 });
  await page.goto("/escalations?view=open");
  for (const n of ["INV-102", "INV-103", "INV-104", "INV-105", "INV-106", "INV-107"]) await expect(page.locator("tr").filter({ hasText: n }).first()).toBeVisible();
});

test("every main page renders", async ({ page }) => {
  await signIn(page);
  for (const [path, text] of [["/decisions", "Every answer the manager gave"], ["/campaigns", "Every campaign, accounted for"], ["/budgets", "Every rupee within limits"], ["/campaigns?view=deliverables", "Every campaign, accounted for"], ["/invitations", "Invitations and negotiations"], ["/board", "Where every deal stands"], ["/creators", "Every creator you work with"], ["/activity", "Everything that happened"], ["/settings", "Workspace settings"], ["/test-lab", "Test lab"]] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: new RegExp(text) })).toBeVisible();
  }
  const health = await (await page.request.get("/api/health")).json();
  expect(health.status).toBe("ok");
  expect(JSON.stringify(health)).not.toMatch(/re_|AIza|secret_value/);
});
