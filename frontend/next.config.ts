import { fileURLToPath } from "node:url"
import type { NextConfig } from "next"

// Repo root: lets the app import the API's dependency-free contracts (e.g. field rules)
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url))

const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:5000"

// Signed-in areas and one-off links must never show up in search results
const NOINDEX = ["/app", "/app/:path*", "/start/:path*", "/d/:path*", "/print/:path*", "/invite/:path*", "/verify-email", "/forgot-password"]

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Dev only: the app also opens on 127.0.0.1 (a second sign-in beside localhost while testing)
  allowedDevOrigins: ["127.0.0.1"],
  turbopack: { root: REPO_ROOT },
  outputFileTracingRoot: REPO_ROOT,
  // Same-origin API: the refresh-token cookie stays first-party and no CORS is needed
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${BACKEND_URL}/api/v1/:path*` }]
  },
  async headers() {
    return [
      // No other site may show these pages in a frame (clickjacking); our own frames still work
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      ...NOINDEX.map((source) => ({ source, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] })),
    ]
  },
}

export default nextConfig
