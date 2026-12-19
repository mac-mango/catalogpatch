import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://www.skupatch.com"),
  title:
    "SkuPatch — Browser-Local Shopify CSV Patcher, Migration Converter & Validator",
  description:
    "Update Shopify prices and inventory from supplier spreadsheets without breaking row order, variant IDs, or image links. 100% browser-local with zero uploads or OAuth.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title:
      "SkuPatch — Browser-Local Shopify CSV Patcher, Migration Converter & Validator",
    description:
      "Update Shopify prices and inventory from supplier spreadsheets without breaking row order, variant IDs, or image links. 100% browser-local with zero uploads or OAuth.",
    siteName: "SkuPatch",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title:
      "SkuPatch — Browser-Local Shopify CSV Patcher, Migration Converter & Validator",
    description:
      "Update Shopify prices and inventory from supplier spreadsheets without breaking row order, variant IDs, or image links. 100% browser-local with zero uploads or OAuth.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-slate-50 text-slate-900 font-sans antialiased selection:bg-emerald-100 selection:text-emerald-900">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
