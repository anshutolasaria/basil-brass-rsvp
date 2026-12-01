import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The dashboard and API routes are inherently dynamic (live DB state), so the
  // aggressive caching defaults are turned off deliberately.
  cacheComponents: false,
  partialPrefetching: false,
};

export default nextConfig;
