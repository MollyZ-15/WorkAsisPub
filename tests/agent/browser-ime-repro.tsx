import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import LiveMarkdownEditor from "@/components/ui/LiveMarkdownEditor";

const TEMPLATE = "### 高光时刻\n\n\n### 感恩小事\n\n\n### 随口说说\n";

function App() {
  const [value, setValue] = useState(TEMPLATE);
  useEffect(() => { (window as unknown as { __value: string }).__value = value; }, [value]);
  return (
    <LiveMarkdownEditor
      id="diary-edit"
      rows={16}
      value={value}
      onChange={setValue}
      placeholder="编辑这一天的生活小记…"
      className="w-full"
      diaryDate="2026-09-19"
    />
  );
}

createRoot(document.getElementById("root")!).render(<App />);
