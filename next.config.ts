import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  output: "standalone",
  experimental: {
    serverActions: { bodySizeLimit: "50mb" },
  },
  webpack: (config) => {
    // bullmq 依赖的 @valkey/valkey-glide 是可选依赖，未安装时会产生解析告警，这里忽略即可
    config.externals = config.externals ?? [];
    config.externals.push({
      "@valkey/valkey-glide": "commonjs @valkey/valkey-glide",
    });
    return config;
  },
};

export default nextConfig;
