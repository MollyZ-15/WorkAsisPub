import { createNativeRpc, deleteNativeSession, DshNativeClient } from "@/lib/agent/dsh-native";

/**
 * 服务端原生客户端工厂:经认证代理(内部服务凭据)访问单 dsh 运行时。
 * DSH_PROXY_URL:compose 内 http://dsh:3082;本机开发缺省 http://127.0.0.1:3082。
 */
export function getNativeClient(): DshNativeClient {
  const baseUrl = (process.env.DSH_PROXY_URL ?? `http://127.0.0.1:${process.env.DSH_PROXY_PORT ?? 3082}`).replace(/\/$/, "");
  const internalSecret = process.env.DSH_INTERNAL_SECRET ?? "";
  const muxUrl = `${baseUrl.replace(/^http/, "ws")}/api/remote.mux`;
  return new DshNativeClient(createNativeRpc({ baseUrl, internalSecret }), {
    url: muxUrl,
    internalSecret,
  });
}

/**
 * 永久删除原生会话(含后代)。DSH_CONTROL_URL:compose 内 http://dsh:3083,
 * 本机开发缺省 http://127.0.0.1:3083。
 */
export function deleteSessionById(sessionId: string) {
  return deleteNativeSession({
    controlUrl: process.env.DSH_CONTROL_URL ?? `http://127.0.0.1:${process.env.DSH_CONTROL_PORT ?? 3083}`,
    internalSecret: process.env.DSH_INTERNAL_SECRET ?? "",
    sessionId,
  });
}
