import { fileURLToPath } from "node:url";

const basePath = process.env.BASE_PATH || "";

const nextConfig = {
  output: "export",
  turbopack: { root: fileURLToPath(new URL("../", import.meta.url)) },
  trailingSlash: true,
  basePath,
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
  },
  assetPrefix: basePath ? `${basePath}/` : undefined,
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
