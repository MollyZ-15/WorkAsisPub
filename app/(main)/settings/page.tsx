import SettingsCenter from "@/components/settings/SettingsCenter";
import { authDisabled } from "@/lib/auth/auth-disabled";

// authEnabled 依赖运行时环境变量(密码是否在运行期配置),不能构建期预渲染——
// Docker 构建时没有 AUTH_PASSWORD_HASH,静态化会把「免登录」烤进 HTML,
// 退出登录卡永远不会出现
export const dynamic = "force-dynamic";

/**
 * 生活侧设置。工作侧走 `/work/settings`，两边渲染同一份正文——
 * 地址分开是为了让模式（由 pathname 推导）留在各自域内。
 */
export default function SettingsPage() {
  // 免登录模式没有会话可退,不渲染退出登录卡
  return <SettingsCenter authEnabled={!authDisabled} desktop={process.env.WORKASIS_DESKTOP === "1"} />;
}
