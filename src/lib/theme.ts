// The Appearance choice (#106, U51): System (no cookie) follows the device; Light or Dark is kept per device in a cookie,
// which the root layout reads so the page has the right colours from the first paint (no inline script, so no CSP change).
export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_COOKIE = "theme";
export const THEME_EVENT = "themechange"; // tells the Toaster, which the root layout renders once

/** The browser bar's colour: the page background of the forced scheme, or both, by media query, for System. */
export const THEME_COLOURS = { light: "#F8FAFC", dark: "#0B1120" } as const;
export const themeColor = (theme: Theme) =>
  theme === "system"
    ? [{ media: "(prefers-color-scheme: light)", color: THEME_COLOURS.light }, { media: "(prefers-color-scheme: dark)", color: THEME_COLOURS.dark }]
    : [{ media: undefined, color: THEME_COLOURS[theme] }];

export const parseTheme = (v: string | undefined): Theme => (v === "light" || v === "dark" ? v : "system");

/** Saves the choice for a year on this device and applies it at once. */
export function applyTheme(theme: Theme) {
  document.cookie = theme === "system" ? `${THEME_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax; Secure` : `${THEME_COOKIE}=${theme}; Max-Age=31536000; Path=/; SameSite=Lax; Secure`;
  if (theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  // The browser bar follows at once too.
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
  for (const { media, color } of themeColor(theme)) {
    const m = Object.assign(document.createElement("meta"), { name: "theme-color", content: color });
    if (media) m.media = media;
    document.head.append(m);
  }
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: theme }));
}
