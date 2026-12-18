"use client";

import { useState } from "react";

/**
 * 账户卡:退出登录。只在设了登录密码时渲染(免登录模式没有会话可退,
 * 由设置页按 authDisabled 决定要不要这张卡)。
 * 退出走 POST /api/auth/logout:失效会话 cookie(含 Domain 变体)并同时
 * 撤销 AI 助手的全部连接;成功后整页跳 /login(不走客户端路由,确保
 * 所有内存态随页面卸载)。
 */
export default function AccountCard() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const doLogout = async () => {
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) {
        setError(`退出失败: ${res.status}`);
        setPending(false);
        return;
      }
    } catch {
      setError("退出失败: 网络错误");
      setPending(false);
      return;
    }
    window.location.assign("/login");
  };

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
      <h2 className="text-[15px] font-bold">账户</h2>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted-foreground)]">
        退出当前浏览器的登录会话,并同时撤销 AI 助手的全部连接;之后访问需重新输入密码。
      </p>
      <button
        type="button"
        disabled={pending}
        onClick={() => void doLogout()}
        className="mt-3 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[#E5484D] hover:bg-[var(--muted)] disabled:opacity-40"
      >
        {pending ? "正在退出…" : "退出登录"}
      </button>
      {error !== null && (
        <p className="mt-2 text-xs text-[#E5484D]" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
