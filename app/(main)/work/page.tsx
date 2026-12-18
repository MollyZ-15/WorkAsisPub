import Dashboard from "@/components/dashboard/Dashboard";

// 与生活仪表盘同一组件,数据按 work 域取(work-life-parity D3)
export const dynamic = "force-dynamic";

export default function WorkDashboardPage() {
  return <Dashboard domain="work" />;
}
