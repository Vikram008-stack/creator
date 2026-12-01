import { redirect } from "next/navigation";

/** Roster upload is a pop-up now (Overview menu icon); keep old links working. */
export default function UploadsPage() {
  redirect("/dashboard?upload=roster");
}
