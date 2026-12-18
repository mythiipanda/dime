import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  experimental: {
    optimizePackageImports: ["lucide-react", "recharts"],
  },
  async rewrites() {
    return [
      { source: "/ask", destination: "/" },
      { source: "/boards", destination: "/" },
      { source: "/notebooks", destination: "/" },
      { source: "/trades", destination: "/" },
      { source: "/cap", destination: "/" },
      { source: "/draft", destination: "/" },
      { source: "/scout", destination: "/" },
      { source: "/compare", destination: "/" },
      { source: "/workflows", destination: "/" },
    ];
  },
};

export default nextConfig;
