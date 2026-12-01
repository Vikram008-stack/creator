import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { testToolsEnabled } from "@/lib/env";
import { listEscalations, listInvitations } from "@/services/dashboard/queries";
import { PageHeading } from "@/components/ui/bits";
import { TestLab } from "@/components/testlab/TestLab";

export const dynamic = "force-dynamic";

export default async function TestLabPage() {
  if (!testToolsEnabled()) notFound();
  const s = await requirePageSession();
  const scope = scopeOf(s);
  const db = await getDb();
  const invs = await listInvitations(db, scope);
  const escs = await listEscalations(db, scope);
  return (
    <>
      <PageHeading eyebrow="Test mode · simulation" title="Test lab" subtitle="Simulated replies travel the real webhook → dedupe → routing → AI → rule engine → outbox path. Nothing is emailed for real." />
      <div className="notice warn"><b>TEST MODE.</b> These tools are disabled in live mode.</div>
      <TestLab
        invitations={invs.sort((a, b) => a.inviteId.localeCompare(b.inviteId)).map((i) => ({ id: i.id, inviteId: i.inviteId, creatorName: i.creatorName, status: i.status }))}
        escalations={escs.map((e) => ({ id: e.id as string, inviteId: e.external_invite_id as string, status: e.status as string }))}
      />
    </>
  );
}
