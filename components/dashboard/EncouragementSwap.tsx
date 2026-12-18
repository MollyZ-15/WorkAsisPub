"use client";

import { useRef, useState } from "react";
import useSWR from "swr";

/**
 * 今日鼓励文案(text/plain 流式)。
 * - aiOn=true:fetch 后逐 chunk 累积渲染(缓存命中即时,重新生成逐 token);
 *   任何数据写入都会经 refreshTaskbook 使本 key 失效,数据指纹变化时服务端
 *   重新生成——无需轮询与手动刷新。空流(生成失败/降级)回退规则模板。
 * - aiOn=false:纯展示服务端算好的模板,不发起请求。
 */
export default function EncouragementSwap({
  fallback,
  aiOn,
}: {
  fallback: string;
  aiOn: boolean;
}) {
  const [live, setLive] = useState("");
  const latestRequest = useRef(0);
  const { data, isValidating } = useSWR(aiOn ? "/api/encouragement" : null, async (url: string) => {
    const request = ++latestRequest.current;
    setLive("");
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    if (res.body === null) return "";
    let acc = "";
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      acc += decoder.decode(value, { stream: true });
      if (request === latestRequest.current) setLive(acc);
    }
    return (acc + decoder.decode()).trim();
  }, {
    revalidateOnFocus: false,
  });

  if (!aiOn) return <p className="text-[13.5px] leading-relaxed">{fallback}</p>;

  const text = (isValidating && live.trim()) || data || fallback;
  return (
    <p className="text-[13.5px] leading-relaxed">{text}</p>
  );
}
