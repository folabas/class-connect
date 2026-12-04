import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  // Lets a second browser profile use http://127.0.0.1:3000 in development, so
  // two different accounts can be signed in side by side (localStorage is per origin).
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
