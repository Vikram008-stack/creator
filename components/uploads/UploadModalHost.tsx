"use client";
import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { UploadForm } from "./UploadForm";
import { ReplyUpload } from "./ReplyUpload";

/**
 * Upload pop-ups, opened from anywhere with ?upload=roster or ?upload=replies
 * (Overview menu icon, dashboard buttons, Escalations page). No separate upload page.
 */
export function UploadModalHost({ testMode, managerEmail, repliesEnabled }: { testMode: boolean; managerEmail: string; repliesEnabled: boolean }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const which = params.get("upload");
  const open = which === "roster" || (which === "replies" && repliesEnabled);

  const close = () => {
    const next = new URLSearchParams(params.toString());
    next.delete("upload");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!open) return null;
  const roster = which === "roster";
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={roster ? "Upload campaign roster" : "Upload creator replies"} onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" style={{ width: roster ? 860 : 980 }}>
        <div className="modal-heading">
          <div>
            <div className="eyebrow">
              <span />
              {roster ? "Excel intake" : testMode ? "Test mode · simulated creator emails" : "Live · uploaded replies run through the real engine"}
            </div>
            <h2>{roster ? "Upload a campaign roster" : "Upload creator email replies"}</h2>
          </div>
          <button className="icon-button" onClick={close} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <p className="modal-description">
          {roster ? "Validate the whole workbook, preview it, then launch outreach in one step." : "Deliver a batch of creator replies through the real email pipeline to create negotiations and escalations."}
        </p>
        {roster ? <UploadForm testMode={testMode} managerEmail={managerEmail} /> : <ReplyUpload />}
      </div>
    </div>
  );
}
