import { appDbPath } from "@/lib/env";
import { bumpAiEpoch, setAiEnabled } from "@/lib/settings/ai";
import { McpAuth, MCP_SCOPES, OAuthError, validScopes } from "./auth";
import { approveOperation, pendingOperations } from "./operations";

export function mcpAuth(): McpAuth {
  if (!process.env.AUTH_PASSWORD_HASH || !process.env.AUTH_SECRET)
    throw new OAuthError("Owner authentication must be configured", 503);
  const origin = process.env.MCP_PUBLIC_ORIGIN ?? process.env.APP_ORIGIN;
  if (
    !origin ||
    !origin.startsWith("https://") ||
    new URL(origin).origin !== origin
  )
    throw new OAuthError("Configure a canonical HTTPS MCP_PUBLIC_ORIGIN", 503);
  return new McpAuth(appDbPath(), origin);
}
export const escapeHtml = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function page(title: string, body: string, cookie?: string): Response {
  return new Response(
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · WorkAsis</title><style>body{font:16px/1.65 system-ui;max-width:760px;margin:48px auto;padding:0 24px;color:#20252b;background:#fafaf8}section{background:white;border:1px solid #ddd;border-radius:12px;padding:20px;margin:20px 0}label{display:block;margin:12px 0}button{padding:9px 16px;margin:8px 8px 0 0;cursor:pointer}code{overflow-wrap:anywhere}small{color:#59616a}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:#315f96}</style></head><body><a href="/settings">返回设置</a><h1>${escapeHtml(title)}</h1>${body}</body></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        "x-content-type-options": "nosniff",
        ...(cookie ? { "set-cookie": cookie } : {}),
      },
    },
  );
}
export function failure(error: unknown): Response {
  const e =
    error instanceof OAuthError ? error : new OAuthError("invalid_request");
  return Response.json(
    { error: e.code },
    { status: e.status, headers: { "cache-control": "no-store" } },
  );
}
export async function boundedBody(
  request: Request,
  limit = 64 * 1024,
): Promise<string> {
  if (Number(request.headers.get("content-length")) > limit)
    throw new OAuthError("request_too_large", 413);
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new OAuthError("request_too_large", 413);
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}
function cookie(name: string, value: string): string {
  return `${name}=${value}; Path=/oauth; HttpOnly; Secure; SameSite=Lax; Max-Age=600`;
}
function csrf(
  request: Request,
  form: URLSearchParams,
  name: string,
  origin: string,
): string {
  if (request.headers.get("origin") !== origin)
    throw new OAuthError("Origin forbidden", 403);
  const nonce = form.get("nonce") ?? "";
  const jar = Object.fromEntries(
    (request.headers.get("cookie") ?? "")
      .split(";")
      .map((s) => s.trim().split("=")),
  );
  if (!nonce || jar[name] !== nonce)
    throw new OAuthError("Invalid CSRF token", 403);
  return nonce;
}
export interface Consent {
  kind: "consent";
  client: string;
  redirect: string;
  challenge: string;
  scopes: string[];
  state: string;
}
export async function oauthHandler(
  request: Request,
  action: string,
  owner: boolean,
  service = mcpAuth(),
): Promise<Response> {
  try {
    const url = new URL(request.url);
    if (request.url.length > 8192)
      throw new OAuthError("request_too_large", 413);
    if (action === "metadata")
      return Response.json({
        issuer: service.origin,
        authorization_endpoint: `${service.origin}/oauth/authorize`,
        token_endpoint: `${service.origin}/oauth/token`,
        registration_endpoint: `${service.origin}/oauth/register`,
        revocation_endpoint: `${service.origin}/oauth/revoke`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        scopes_supported: MCP_SCOPES,
      });
    if (action === "resource")
      return Response.json({
        resource: service.resource,
        authorization_servers: [service.origin],
        scopes_supported: MCP_SCOPES,
        bearer_methods_supported: ["header"],
      });
    // Anonymous traffic cannot exhaust the owner's approval/emergency budget.
    if (["authorize", "manage"].includes(action) && !owner)
      return Response.redirect(
        `${service.origin}/login?callbackUrl=${encodeURIComponent(url.pathname + url.search)}`,
        303,
      );
    service.limit(
      `${owner ? "owner" : "public"}:oauth:${action}`,
      action === "register" ? 20 : 120,
    );
    if (action === "register" && request.method === "POST") {
      const body = JSON.parse(await boundedBody(request));
      return Response.json(
        {
          ...service.register(body),
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        },
        { status: 201, headers: { "cache-control": "no-store" } },
      );
    }
    if (["token", "revoke"].includes(action) && request.method === "POST") {
      if (
        !request.headers
          .get("content-type")
          ?.startsWith("application/x-www-form-urlencoded")
      )
        throw new OAuthError("invalid_request");
      const form = new URLSearchParams(await boundedBody(request));
      const client = form.get("client_id") ?? "";
      service.client(client);
      service.limit(`client:${client}`, 60);
      if (action === "revoke") {
        service.revokeToken(form.get("token") ?? "", client);
        return new Response(null, { status: 200 });
      }
      const resource = form.get("resource") ?? "";
      const tokens =
        form.get("grant_type") === "authorization_code"
          ? service.exchange(
              form.get("code") ?? "",
              client,
              form.get("redirect_uri") ?? "",
              form.get("code_verifier") ?? "",
              resource,
            )
          : form.get("grant_type") === "refresh_token"
            ? service.refresh(form.get("refresh_token") ?? "", client, resource)
            : null;
      if (!tokens) throw new OAuthError("unsupported_grant_type");
      return Response.json(tokens, {
        headers: { "cache-control": "no-store", pragma: "no-cache" },
      });
    }
    if (!["authorize", "manage"].includes(action))
      throw new OAuthError("invalid_request");
    if (!owner)
      return Response.redirect(
        `${service.origin}/login?callbackUrl=${encodeURIComponent(url.pathname + url.search)}`,
        303,
      );
    if (action === "authorize" && request.method === "GET") {
      if (!service.enabled())
        throw new OAuthError("temporarily_unavailable", 503);
      if (
        url.searchParams.get("response_type") !== "code" ||
        url.searchParams.get("code_challenge_method") !== "S256" ||
        url.searchParams.get("resource") !== service.resource
      )
        throw new OAuthError("invalid_request");
      const consent: Consent = {
        kind: "consent",
        client: url.searchParams.get("client_id") ?? "",
        redirect: url.searchParams.get("redirect_uri") ?? "",
        challenge: url.searchParams.get("code_challenge") ?? "",
        scopes: (url.searchParams.get("scope") || "life:read work:read").split(
          " ",
        ),
        state: url.searchParams.get("state") ?? "",
      };
      service.validateAuthorization(
        consent.client,
        consent.redirect,
        consent.challenge,
        consent.scopes,
      );
      const client = service.client(consent.client);
      const nonce = service.pending(consent);
      return page(
        "授权外部 AI 访问",
        `<p>客户端名称由对方声明：<strong>${escapeHtml(client.client_name)}</strong></p><p>授权后，所选数据会传给该客户端用于分析。只选择你需要的权限。</p><p>回调地址：<code>${escapeHtml(consent.redirect)}</code></p><form method="post"><input type="hidden" name="nonce" value="${nonce}"><section>${consent.scopes.map((scope) => `<label><input type="checkbox" name="scope" value="${scope}" ${scope.endsWith(":read") ? "checked" : ""}> ${scope.startsWith("work") ? "工作" : "生活"}：${scope.endsWith(":read") ? "查询" : "新增和修改（高影响操作需另行批准）"}</label>`).join("")}</section><button name="decision" value="allow">授权所选权限</button><button name="decision" value="deny">拒绝</button></form>`,
        cookie("mcp-consent", nonce),
      );
    }
    if (action === "authorize" && request.method === "POST") {
      const form = new URLSearchParams(await boundedBody(request));
      const pending = service.consumePending<Consent>(
        csrf(request, form, "mcp-consent", service.origin),
      );
      if (pending.kind !== "consent") throw new OAuthError("invalid_request");
      const redirect = new URL(pending.redirect);
      if (pending.state) redirect.searchParams.set("state", pending.state);
      if (form.get("decision") !== "allow")
        redirect.searchParams.set("error", "access_denied");
      else {
        const scopes = form.getAll("scope");
        if (
          !validScopes(scopes) ||
          scopes.some((s) => !pending.scopes.includes(s))
        )
          throw new OAuthError("invalid_scope");
        redirect.searchParams.set(
          "code",
          service.authorize(
            pending.client,
            pending.redirect,
            pending.challenge,
            scopes,
          ),
        );
      }
      return new Response(null, {
        status: 303,
        headers: {
          location: redirect.href,
          "cache-control": "no-store",
          "set-cookie": cookie("mcp-consent", ""),
        },
      });
    }
    if (action === "manage" && request.method === "POST") {
      const form = new URLSearchParams(await boundedBody(request));
      const pending = service.consumePending<{ kind: string }>(
        csrf(request, form, "mcp-manage", service.origin),
      );
      if (pending.kind !== "manage") throw new OAuthError("invalid_request");
      switch (form.get("action")) {
        case "enable":
          service.setEnabled(true);
          break;
        case "disable":
          service.setEnabled(false);
          break;
        case "revoke":
          service.revokeGrant(form.get("grant") ?? "");
          break;
        case "approve":
          approveOperation(
            service,
            form.get("grant") ?? "",
            form.get("operation") ?? "",
          );
          break;
        case "emergency":
          service.setEnabled(false);
          setAiEnabled(service.file, false);
          bumpAiEpoch(service.file);
          break;
        default:
          throw new OAuthError("invalid_request");
      }
      return Response.redirect(`${service.origin}/oauth/manage`, 303);
    }
    const nonce = service.pending({ kind: "manage" });
    const hidden = `<input type="hidden" name="nonce" value="${nonce}">`;
    const grants = service
      .grants()
      .map(
        (g) =>
          `<section><strong>${escapeHtml(service.client(g.client).client_name)}</strong><p>${escapeHtml(JSON.parse(g.scopes).join(", "))}</p><small>${g.revoked ? "已撤销" : `有效至 ${new Date(g.expires * 1000).toISOString()}`}</small>${g.revoked ? "" : `<form method="post">${hidden}<input type="hidden" name="grant" value="${g.id}"><button name="action" value="revoke">撤销此授权</button></form>`}</section>`,
      )
      .join("");
    const operations = pendingOperations(service)
      .map(
        (op) =>
          `<section><h3>${escapeHtml(op.name)} · ${op.domain === "work" ? "工作" : "生活"}</h3><p>客户端：${escapeHtml(service.client(service.activeGrant(op.grant_id).client).client_name)}</p><p>以下是待执行的具体内容；批准仅对本次操作、当前数据位置和版本有效。</p><pre>${escapeHtml(JSON.stringify(JSON.parse(op.input), null, 2))}</pre><details><summary>修改前数据</summary><pre>${escapeHtml(op.before_text)}</pre></details><form method="post">${hidden}<input type="hidden" name="grant" value="${op.grant_id}"><input type="hidden" name="operation" value="${op.id}"><button name="action" value="approve">批准本次操作</button></form></section>`,
      )
      .join("");
    return page(
      "外部 AI 连接",
      `<p>MCP 地址：<code>${service.resource}</code></p><p>状态：${service.enabled() ? "已开启" : "已关闭"}。关闭会撤销全部现有授权，重新开启后需重新授权。</p><form method="post">${hidden}<button name="action" value="${service.enabled() ? "disable" : "enable"}">${service.enabled() ? "关闭 MCP 并撤销授权" : "开启 MCP"}</button><button name="action" value="emergency">紧急停用全部 AI 并撤销授权</button></form><h2>待批准操作</h2>${operations || "<p>暂无待批准操作</p>"}<h2>客户端授权</h2>${grants || "<p>暂无授权</p>"}`,
      cookie("mcp-manage", nonce),
    );
  } catch (error) {
    return failure(error);
  }
}
