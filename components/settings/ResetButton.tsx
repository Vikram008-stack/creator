"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { RotateCcw, X } from "lucide-react";
import { ResetData } from "./ResetData";

/** Overview: "Reset data" button that opens the type-RESET confirmation. */
export function ResetButton({ canEdit }: { canEdit: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="button secondary" onClick={() => setOpen(true)} disabled={!canEdit}>
        <RotateCcw size={15} />
        Reset data
      </button>
      {open && typeof document !== "undefined" ? createPortal(
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Reset data" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="modal" style={{ width: 520 }}>
            <div className="modal-heading">
              <h2>Reset all data?</h2>
              <button className="button ghost small" onClick={() => setOpen(false)} aria-label="Close">
                <X size={14} />
              </button>
            </div>
            <ResetData canEdit={canEdit} />
          </div>
        </div>
      , document.body) : null}
    </>
  );
}
