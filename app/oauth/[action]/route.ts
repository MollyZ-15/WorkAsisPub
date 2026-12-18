import { auth } from "@/auth";
import { failure, oauthHandler } from "@/lib/mcp/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handle(
  request: Request,
  context: { params: Promise<{ action: string }> },
) {
  try {
    const { action } = await context.params;
    return await oauthHandler(
      request,
      action,
      ["authorize", "manage"].includes(action) ? !!(await auth()) : false,
    );
  } catch (error) {
    return failure(error);
  }
}
export const GET = handle;
export const POST = handle;
