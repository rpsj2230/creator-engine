import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ServiceWorker } from "@/components/service-worker";

export const metadata: Metadata = {
  title: { default: "Creator Engine", template: "%s · Creator Engine" },
  description: "AI-powered creator business engine: brand brain, content, publishing and growth.",
  applicationName: "Creator Engine",
  appleWebApp: { capable: true, title: "Creator Engine", statusBarStyle: "default" },
  };

export const viewport: Viewport = {
  themeColor: "#1e3a8a",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
