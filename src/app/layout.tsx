import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { Toaster } from "@/components/ui/sonner";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", variable: "--font-jakarta" });

export const metadata: Metadata = { title: "Course-manager" };
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // The phone's browser bar matches the page's background in each scheme (U36).
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F8FAFC" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1120" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection(); // render per request, so Next.js applies the CSP nonce from src/proxy.ts
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value); // #106: set on <html> only for Light or Dark
  return (
    <html lang="en" className={jakarta.variable} data-theme={theme === "system" ? undefined : theme}>
      <body>
        {children}
        <Toaster initialTheme={theme} />
      </body>
    </html>
  );
}
