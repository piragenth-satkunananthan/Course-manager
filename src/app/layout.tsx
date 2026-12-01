import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { Toaster } from "@/components/ui/sonner";
import { parseTheme, THEME_COOKIE, themeColor } from "@/lib/theme";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap", variable: "--font-jakarta" });

export const metadata: Metadata = { title: "Course-manager" };
const readTheme = async () => parseTheme((await cookies()).get(THEME_COOKIE)?.value);

// The phone's browser bar matches the page's background: by scheme for System, or the forced theme's (U36, U51).
export async function generateViewport(): Promise<Viewport> {
  const theme = await readTheme();
  return { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: themeColor(theme).map(({ media, color }) => (media ? { media, color } : { color })) };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection(); // render per request, so Next.js applies the CSP nonce from src/proxy.ts
  const theme = await readTheme(); // #106: set on <html> only for Light or Dark
  return (
    <html lang="en" className={jakarta.variable} data-theme={theme === "system" ? undefined : theme}>
      <body>
        {children}
        <Toaster initialTheme={theme} />
      </body>
    </html>
  );
}
