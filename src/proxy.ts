// Per-request CSP nonce (§12). Next.js 16 calls this file proxy.ts (it was middleware.ts).
import { NextResponse, type NextRequest } from "next/server";

function blobOrigin() {
  try {
    return process.env.ATTACHMENTS_BLOB_ENDPOINT ? ` ${new URL(process.env.ATTACHMENTS_BLOB_ENDPOINT).origin}` : "";
  } catch {
    return "";
  }
}

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // Radix and sonner set inline styles; a nonce would disable 'unsafe-inline', so styles allow it. Scripts stay nonce-only.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    // The browser sends Attachments straight to Blob storage (#57): Azure in production, Azurite in development and tests.
    `connect-src 'self'${blobOrigin()}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'", // HTTPS is enforced by Caddy and HSTS, so no upgrade-insecure-requests
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
