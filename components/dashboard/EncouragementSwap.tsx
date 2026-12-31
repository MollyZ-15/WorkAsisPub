"use client";

import { useRef, useState } from "react";
import useSWR from "swr";
import { readStreamEvents } from "@/lib/agent/stream-events";

/** A partial AI reply is a preview, never the cached encouragement. */
export default function EncouragementSwap({ fallback, aiOn }: { fallback: string; aiOn: boolean }) {
  const [live, setLive] = useState("");
  const [stage, setStage] = useState("");
  const [failed, setFailed] = useState(false);
  const latestRequest = useRef(0);
  const { data, isValidating } = useSWR(aiOn ? "/api/encouragement" : null, async (url: string) => {
    const request = ++latestRequest.current;
    const current = () => request === latestRequest.current;
    setLive("");
    setFailed(false);
    setStage("AI 正在整理今日记录…");
    try {
      const res = await fetch(url, { headers: { accept: "text/event-stream", "x-workasis-stream": "1" } });
      if (!res.ok) throw new Error(String(res.status));
      let acc = "";
      if (res.headers.get("x-workasis-stream") === "1") {
        const terminal = await readStreamEvents<{ text: string }>(res, event => {
          if (!current()) return;
          if (event.type === "activity") setStage(event.activity.phase === "output" ? "AI 正在写鼓励…" : "AI 正在整理今日记录…");
          if (event.type === "text_delta") { acc += event.text; setLive(acc); setStage("AI 正在写鼓励…"); }
          if (event.type === "text_replace") { acc = event.text; setLive(acc); }
        });
        if (terminal.status !== "success" || typeof terminal.result?.text !== "string") throw new Error("鼓励未完成");
        return terminal.result.text.trim();
      }
      // Existing server versions can still serve plain text while rolling out.
      if (!res.body) return "";
      const reader = res.body.getReader(), decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        if (current()) setLive(acc);
      }
      return (acc + decoder.decode()).trim();
    } catch {
      if (current()) { setLive(""); setFailed(true); }
      return "";
    } finally {
      if (current()) setStage("");
    }
  }, { revalidateOnFocus: false });

  if (!aiOn) return <p className="text-[13.5px] leading-relaxed">{fallback}</p>;
  const text = (isValidating && live.trim()) || (!failed && data) || fallback;
  return <>
    <p className="text-[13.5px] leading-relaxed">{text}</p>
    {isValidating && stage && <p role="status" className="mt-1 text-[11px] text-[var(--muted-foreground)]">{stage}</p>}
    {failed && <p role="status" className="mt-1 text-[11px] text-[var(--muted-foreground)]">AI 鼓励暂未生成完成</p>}
  </>;
}
