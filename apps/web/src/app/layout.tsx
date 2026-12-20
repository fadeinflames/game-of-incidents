import type { Metadata, Viewport } from "next";
import { PwaSetup } from "@/components/pwa-setup";
import { SITE_URL } from "@/lib/site";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width", initialScale: 1, viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f1f0e9" },
    { media: "(prefers-color-scheme: dark)", color: "#141617" },
  ],
};

export const metadata: Metadata = {
  // absolute URLs for og:image and og:url: link previews (Telegram) ignore relative ones
  metadataBase: new URL(SITE_URL),
  title: { default: "Game of Incidents", template: "%s · Game of Incidents" },
  description: "Game of Incidents: тренажёр инцидентов с живыми окружениями",
  openGraph: { type: "website", locale: "ru_RU", siteName: "Game of Incidents", url: "/" },
  twitter: { card: "summary_large_image" },
  applicationName: "Game of Incidents",
  appleWebApp: { capable: true, title: "GOI", statusBarStyle: "black-translucent" },
  manifest: "/manifest.webmanifest",
  icons: { icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }, { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }], apple: "/icons/apple-touch-icon.png" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body className="min-h-screen antialiased" style={{ padding: "env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)" }}>
        <PwaSetup />
        {children}
      </body>
    </html>
  );
}
