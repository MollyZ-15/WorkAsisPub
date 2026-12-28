export const dynamic = "force-dynamic";

/** Launcher readiness receipt. This is not a public or production health endpoint. */
export function GET() {
  if (process.env.WORKASIS_PORTABLE !== "1" || !process.env.WORKASIS_PORTABLE_INSTANCE) {
    return new Response(null, { status: 404 });
  }
  return Response.json({ instance: process.env.WORKASIS_PORTABLE_INSTANCE });
}
