import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ServiceWorker } from "@/components/service-worker";

export const metadata: Metadata = {
  title: { default: "Social Media", template: "%s · Social Media" },
  description: "AI-powered creator business engine: brand brain, content, publishing and growth.",
  applicationName: "Social Media",
  appleWebApp: { capable: true, title: "Social Media", statusBarStyle: "default" },
  };

export const viewport: Viewport = {
  themeColor: "#3b82f6",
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
