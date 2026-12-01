"use client"

import { Toaster as Sonner, type ToasterProps } from "sonner"
import { useEffect, useState } from "react"
import { useMediaQuery } from "@/hooks/use-media-query"
import { THEME_EVENT, type Theme } from "@/lib/theme"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ initialTheme = "system", ...props }: ToasterProps & { initialTheme?: Theme }) => {
  // Follows the Appearance choice (#106): System follows the device, like the page.
  const [theme, setTheme] = useState<Theme>(initialTheme)
  useEffect(() => {
    const on = (e: Event) => setTheme((e as CustomEvent<Theme>).detail)
    window.addEventListener(THEME_EVENT, on)
    return () => window.removeEventListener(THEME_EVENT, on)
  }, [])
  // Bottom centre above the bottom nav on phones, bottom right on desktop (design-system §5).
  const desktop = useMediaQuery("(min-width: 768px)")
  return (
    <Sonner
      position={desktop ? "bottom-right" : "bottom-center"}
      mobileOffset={{ bottom: 88 }}
      theme={theme}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
