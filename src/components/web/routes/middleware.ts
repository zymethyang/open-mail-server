import type http from "node:http";
import { HttpError } from "../../httpError/index.js";
import { connectionIsSecure } from "./shared.js";

export function setSecurityHeaders(response: http.ServerResponse, request: http.IncomingMessage): void {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("X-Frame-Options", "DENY");
  if (connectionIsSecure(request)) {
    response.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  }
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; connect-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-src 'self'; frame-ancestors 'none'"
  );
}

export function enforceOriginCheck(request: http.IncomingMessage, host: string): void {
  const method = request.method || "GET";
  if (method === "GET" || method === "HEAD") {
    return;
  }
  const origin = request.headers.origin;
  const fetchSite = request.headers["sec-fetch-site"];
  const site = (Array.isArray(fetchSite) ? fetchSite[0] : fetchSite || "").toLowerCase();
  if (site === "cross-site") {
    throw new HttpError(403, "Origin is not allowed");
  }
  if (!origin) {
    return;
  }
  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new HttpError(403, "Origin is not allowed");
  }
  if (originHost.toLowerCase() !== host.toLowerCase()) {
    throw new HttpError(403, "Origin is not allowed");
  }
}