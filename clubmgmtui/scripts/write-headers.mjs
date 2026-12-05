// Writes out/_headers for Cloudflare Pages after `next build`.
// connect-src is limited to the API origin baked into this build.
import { writeFileSync } from "node:fs";
import nextEnv from "@next/env";

// Load .env, .env.production, .env.local … exactly as `next build` did, so the CSP matches
// the API address that was baked into the JavaScript.
nextEnv.loadEnvConfig(process.cwd(), false);

const configured = process.env.NEXT_PUBLIC_API_BASE_URL;
if (!configured) {
  console.warn(
    "NEXT_PUBLIC_API_BASE_URL is not set: the app and its CSP will use http://localhost:4000",
  );
}
const api = new URL(configured ?? "http://localhost:4000").origin;

// Next's static export inlines small bootstrap scripts, so script-src needs 'unsafe-inline'
// (nonces need a server). Everything else is locked to this site and the API.
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self' ${api}`,
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const headers = `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains

/_next/static/*
  Cache-Control: public, max-age=31536000, immutable
`;

writeFileSync("out/_headers", headers);
console.log(`out/_headers written (connect-src ${api})`);
