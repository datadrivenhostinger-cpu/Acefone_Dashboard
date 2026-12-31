import type { Metadata } from "next";
import { Figtree } from "next/font/google";
import { Shell } from "@/components/shell";
import "./globals.css";

const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree" });

export const metadata: Metadata = {
  title: { default: "Acefone Dashboard", template: "%s | Acefone Dashboard" },
  description: "Search and traffic reporting for Acefone",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${figtree.variable} antialiased`}>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
