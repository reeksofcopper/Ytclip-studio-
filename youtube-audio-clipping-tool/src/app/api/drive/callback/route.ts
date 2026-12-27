import { exchangeCodeAndStore, requestOrigin } from "@/lib/driveAuth";

export const dynamic = "force-dynamic";

/** OAuth redirect target. Exchanges the code and stores the refresh token server-side. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = requestOrigin(request);
  const error = url.searchParams.get("error");
  if (error) {
    return Response.redirect(`${origin}/?drive=error&reason=${encodeURIComponent(error)}`, 302);
  }
  const code = url.searchParams.get("code");
  if (!code) {
    return Response.redirect(`${origin}/?drive=error&reason=missing-code`, 302);
  }
  try {
    await exchangeCodeAndStore(code, origin);
    return Response.redirect(`${origin}/?drive=connected`, 302);
  } catch (err) {
    const reason = err instanceof Error ? err.message : "oauth-failed";
    return Response.redirect(`${origin}/?drive=error&reason=${encodeURIComponent(reason)}`, 302);
  }
}
