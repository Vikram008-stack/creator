import InvitationsPage from "../invitations/page";

export const dynamic = "force-dynamic";

/** Creator roster: its own sidebar page. */
export default async function CreatorsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return InvitationsPage({ searchParams: Promise.resolve({ ...sp, view: "creators" }) });
}
