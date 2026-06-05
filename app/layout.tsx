import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Horserace Bot",
  description: "Chat with Thoro-Graph race-card data.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
