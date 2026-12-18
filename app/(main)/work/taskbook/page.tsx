import { Suspense } from "react";
import TaskbookWorkspace from "@/components/taskbook/TaskbookWorkspace";

// 与生活任务书同一组件,数据按 work 域取(work-life-parity D3);
// 组件按地址自取域,习惯/数量/事件/日记区在 work 侧不渲染
export default function WorkTaskbookPage() {
  return (
    <Suspense fallback={<p role="status">加载任务书…</p>}>
      <TaskbookWorkspace />
    </Suspense>
  );
}
