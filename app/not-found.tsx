import Link from "next/link";

export default function NotFound() {
  return (
    <div className="login-wrap">
      <div className="login-card">
        <h1>Not found</h1>
        <p className="muted tiny" style={{ margin: "8px 0 16px" }}>This page does not exist or you do not have access to it.</p>
        <Link className="button primary" href="/dashboard">Back to dashboard</Link>
      </div>
    </div>
  );
}
