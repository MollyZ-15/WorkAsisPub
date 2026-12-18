"use client";

import { useActionState, useEffect } from "react";
import { authenticate, type LoginState } from "./actions";

export function LoginForm({ callbackUrl }: { callbackUrl?: string }) {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(
    authenticate,
    { error: null },
  );

  useEffect(() => {
    if (state.redirectTo) window.location.assign(state.redirectTo);
  }, [state.redirectTo]);

  return (
    <form action={formAction} className="flex w-full flex-col gap-4">
      {callbackUrl ? <input type="hidden" name="callbackUrl" value={callbackUrl} /> : null}
      <label className="flex flex-col gap-2 text-sm text-[var(--muted-foreground)]">
        密码
        <input
          type="password"
          name="password"
          required
          autoFocus
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--muted)] px-4 py-3 text-base text-[var(--foreground)] outline-none transition-colors focus:border-[var(--primary)]"
        />
      </label>
      {state.error && (
        <p className="text-sm text-red-500" role="alert">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="rounded-[var(--radius)] bg-[var(--primary)] px-4 py-3 text-base font-medium text-white transition-colors hover:bg-[var(--primary-strong)] disabled:opacity-60"
      >
        {pending ? "登录中…" : "登录"}
      </button>
    </form>
  );
}
