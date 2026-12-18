import { appDbPath } from "@/lib/env";
import { listIntegrations } from "@/lib/settings/integrations";

/** GET /api/settings/integrations — 设置中心聚合状态(密钥已脱敏)。 */
export async function GET() {
  return Response.json({ integrations: listIntegrations(appDbPath()) });
}
