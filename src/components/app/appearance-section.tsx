"use client";
// Settings → Appearance (#106, U51; design-system §7.6): System, Light or Dark for this device. A change applies at once,
// with no reload, and is kept in a cookie so the next page load starts in the right colours.
import { useState } from "react";
import { applyTheme, parseTheme, type Theme } from "@/lib/theme";
import { Segmented } from "./segmented";

export function AppearanceSection({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState<Theme>(initial);
  return (
    <section id="appearance" aria-labelledby="appearance-heading" className="scroll-mt-4 rounded-md border border-border bg-card p-4 md:p-6">
      <h2 id="appearance-heading" className="text-title font-semibold">Appearance</h2>
      <p className="mt-1 text-sm text-muted-foreground">System follows this device&apos;s light or dark setting. The choice is kept on this device only.</p>
      <div className="mt-4">
        <Segmented
          label="Appearance"
          value={theme}
          options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]}
          onSelect={(v) => {
            const t = parseTheme(v);
            setTheme(t);
            applyTheme(t);
          }}
        />
      </div>
    </section>
  );
}
