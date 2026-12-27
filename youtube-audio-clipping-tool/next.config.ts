import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep database drivers out of the bundle so their on-disk assets
  // (PGlite WASM/data files) resolve from node_modules at runtime.
  serverExternalPackages: ["@electric-sql/pglite", "pg", "drizzle-orm"],
};

export default nextConfig;
