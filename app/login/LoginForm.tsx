"use client";
import { useActionState } from "react";
import { passwordSignIn } from "./actions";

export function LoginForm({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState(passwordSignIn, undefined);
  return (
    <form action={action} className="form-col" aria-label="Manager sign in">
      <label>
        Email
        <input className="input" name="email" type="email" autoComplete="username" required disabled={disabled} />
      </label>
      <label>
        Password
        <input className="input" name="password" type="password" autoComplete="current-password" required disabled={disabled} />
      </label>
      {state && "error" in state ? <p className="notice bad" role="alert">{state.error}</p> : null}
      <button className="button primary" type="submit" disabled={disabled || pending}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
