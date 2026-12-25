import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Novice 3D Chess World",
  description: "Parent-gated 3D chess houses — Blunder to Boss",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
