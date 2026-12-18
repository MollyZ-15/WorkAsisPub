import Dashboard from "@/components/dashboard/Dashboard";

// 问候语/日期/streak 都是请求时数据，禁止构建期静态化
export const dynamic = "force-dynamic";

export default function DashboardPage() {
  return <Dashboard domain="life" />;
}
