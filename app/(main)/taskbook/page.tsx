import { Suspense } from "react";
import TaskbookWorkspace from "@/components/taskbook/TaskbookWorkspace";

export default function TaskbookPage() {
  return (
    <Suspense fallback={<p role="status">加载任务书…</p>}>
      <TaskbookWorkspace />
    </Suspense>
  );
}
