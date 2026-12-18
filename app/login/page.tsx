import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "登录 · WorkAsis" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string }> }) {
  const { callbackUrl } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--background)] px-6">
      <div className="flex w-full max-w-sm flex-col items-center gap-8 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] p-8">
        <h1 className="text-2xl font-semibold text-[var(--foreground)]">
          WorkAsis
        </h1>
        <LoginForm callbackUrl={callbackUrl} />
      </div>
    </main>
  );
}
