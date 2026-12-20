import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/", name: "Game of Incidents", short_name: "GOI",
    description: "Тренажёр инцидентов с живыми окружениями", start_url: "/scenarios", scope: "/",
    display: "standalone", background_color: "#141617", theme_color: "#141617",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
