"use client";

export default function Error({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="panel" style={{ padding: 24 }}>
      <h3 style={{ color: "#660078" }}>Something went wrong loading this page</h3>
      <p className="tiny muted" style={{ margin: "8px 0 14px" }}>{error.message}</p>
      <button className="button primary small" onClick={reset}>Try again</button>
    </div>
  );
}
