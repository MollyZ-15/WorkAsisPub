import SettingsCenter from "@/components/settings/SettingsCenter";
import { authDisabled } from "@/lib/auth/auth-disabled";

// 同 /settings:authEnabled 依赖运行时环境变量,不能构建期预渲染
export const dynamic = "force-dynamic";

/**
 * 工作侧设置，与 `/settings` 同一份正文。
 *
 * 这里必须有自己的地址：模式由 pathname 推导（lib/mode.ts），工作导航的「设置」
 * 若指向生活域的 `/settings`，点一下模式就变回 Life，导航整排换成生活那套。
 */
export default function WorkSettingsPage() {
  return <SettingsCenter authEnabled={!authDisabled} desktop={process.env.WORKASIS_DESKTOP === "1"} />;
}
