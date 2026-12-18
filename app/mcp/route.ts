import { handleMcp } from "@/lib/mcp/server";
import { mcpAuth, failure } from "@/lib/mcp/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handle(request: Request) {
  try {
    return await handleMcp(request, mcpAuth());
  } catch (error) {
    return failure(error);
  }
}
export const POST = handle;
export const GET = handle;
export const DELETE = handle;
