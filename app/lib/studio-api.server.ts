import { verifyStudioRequest } from "./preview.server";

/** Studio calls these cross-origin with a Bearer secret (no cookies), so a wildcard origin is safe. */
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization",
  "Access-Control-Max-Age": "600",
};

export function studioPreflight(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function studioJson(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { ...CORS_HEADERS, "Cache-Control": "private, no-store" },
  });
}

/**
 * Returns an error response when the request isn't from a signed-in Studio session, else null.
 * CORS preflights (OPTIONS, never authenticated) reach the loader, so they're answered here.
 */
export async function requireStudio(request: Request): Promise<Response | null> {
  if (request.method === "OPTIONS") return studioPreflight();
  if (await verifyStudioRequest(request)) return null;
  return studioJson({ error: "Unauthorized" }, 401);
}
