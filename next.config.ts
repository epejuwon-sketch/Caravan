import type { NextConfig } from "next";

// Dev-only: Next 16 blocks cross-origin dev resource requests (the HMR socket)
// unless the proxy host is allow-listed, which otherwise leaves the browser
// with server-rendered HTML and no hydration.
const devOrigins = (process.env.DEV_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((origin) =>
    origin
      .trim()
      .replace(/^https?:\/\//, "")
      .replace(/\/$/, ""),
  )
  .filter(Boolean);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ["postgres", "@node-rs/argon2"],
  ...(devOrigins.length > 0 ? { allowedDevOrigins: devOrigins } : {}),
};

export default nextConfig;
