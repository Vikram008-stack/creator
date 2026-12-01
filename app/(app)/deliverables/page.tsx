import { redirect } from "next/navigation";

/** Deliverables now live on the combined Campaigns page. */
export default function DeliverablesPage() {
  redirect("/campaigns?view=deliverables");
}
