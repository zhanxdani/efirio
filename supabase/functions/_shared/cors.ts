// CORS for APP_URL only and the error envelope { error: { code, message } } (SPEC §9).

function allowedOrigin(): string {
  const url = Deno.env.get("APP_URL");
  if (!url) return "*";
  try {
    return new URL(url).origin;
  } catch {
    return "*";
  }
}

export function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": allowedOrigin(),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export function preflight(req: Request): Response | null {
  return req.method === "OPTIONS" ? new Response("ok", { headers: corsHeaders() }) : null;
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: corsHeaders() });
}

export function fail(code: string, message: string, status = 400): Response {
  return Response.json({ error: { code, message } }, { status, headers: corsHeaders() });
}
