/** Browser DSH traffic always stays on the application's origin. */

/** 直连型主机:IP 字面量或本机名,走「同主机 + 直连端口」入口。 */
export function isDirectHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "[::1]" ||
    /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname)
  );
}

export function dshProxyOrigin({
  requestHost,
  requestProto,
}: {
  requestHost: string;
  requestProto: string;
}): string {
  if (!["http", "https"].includes(requestProto)) throw new Error("Invalid request protocol");
  return new URL("/dsh/", `${requestProto}://${requestHost}`).href;
}
