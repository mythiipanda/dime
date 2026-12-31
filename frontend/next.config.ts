import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  experimental: {
    optimizePackageImports: ["@phosphor-icons/react", "recharts"],
  },
  async rewrites() {
    return [
      { source: "/project", destination: "/" },
      { source: "/dashboards", destination: "/" },
      { source: "/sources", destination: "/" },
      { source: "/ask", destination: "/" },
      { source: "/boards", destination: "/" },
      { source: "/notebooks", destination: "/" },
      { source: "/trades", destination: "/" },
      { source: "/cap", destination: "/" },
      { source: "/draft", destination: "/" },
      { source: "/scout", destination: "/" },
      { source: "/compare", destination: "/" },
      { source: "/workflows", destination: "/" },
      { source: "/league", destination: "/" },
      { source: "/planner", destination: "/" },
      { source: "/scenarios", destination: "/" },
      { source: "/matchups", destination: "/" },
      { source: "/history", destination: "/" },
      { source: "/awards", destination: "/" },
      { source: "/data", destination: "/" },
      { source: "/library", destination: "/" },
      { source: "/today", destination: "/" },
    ];
  },
};

export default nextConfig;
