import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Node-only packages stay out of the server bundle.
  serverExternalPackages: ["exceljs", "@electric-sql/pglite", "pg"],
  outputFileTracingIncludes: { "/**": ["./supabase/migrations/*.sql"] },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
