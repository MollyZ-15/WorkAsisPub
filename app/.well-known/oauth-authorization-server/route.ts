import { failure, oauthHandler } from "@/lib/mcp/http";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    return await oauthHandler(request, "metadata", false);
  } catch (error) {
    return failure(error);
  }
}
