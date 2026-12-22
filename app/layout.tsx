import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Notes to Next Steps",
  description: "Paste messy notes, get a summary and action items, and keep every task in one place.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
