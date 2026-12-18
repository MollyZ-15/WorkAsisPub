import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "WorkAsis",
    short_name: "WorkAsis",
    description: "个人工作台",
    // 固定指向 /launch，由它在请求时按上次使用的模式决定去哪；这里做动态值没有用
    // （manifest 会被浏览器激进缓存）。见 app/launch/route.ts。
    start_url: "/launch",
    display: "standalone",
    background_color: "#FAFAFC",
    theme_color: "#8C7CF0",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
