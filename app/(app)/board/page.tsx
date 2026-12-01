import InvitationsPage from "../invitations/page";

export const dynamic = "force-dynamic";

/** Deal board: its own sidebar page (same data as Invitations, board layout). */
export default async function BoardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return InvitationsPage({ searchParams: Promise.resolve({ ...sp, view: "board" }) });
}
