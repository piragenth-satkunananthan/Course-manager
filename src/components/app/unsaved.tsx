"use client";
// Beside a Save button (#242): says that something isn't saved, and asks before a link or closing the page loses it.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

let leaving = false;
/** Loads the page after signing out or deleting the account: nothing here can be saved any more, so nothing is asked. */
export function leaveTo(path: string) {
  leaving = true;
  window.location.replace(path);
}

/** `what`: the settings it is about, as their heading says. The browser's own Back button can't be asked about. */
export function Unsaved({ when, what }: { when: boolean; what: string }) {
  const router = useRouter();
  const [leavingTo, setLeavingTo] = useState<string | null>(null);

  useEffect(() => {
    if (!when) return;
    const close = (e: BeforeUnloadEvent) => {
      if (!leaving) e.preventDefault();
    };
    // Before the link's own handler, and only for a link that would show another page of the app in this tab.
    const click = (e: MouseEvent) => {
      const a = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (!a || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === "_blank" || a.hasAttribute("download")) return;
      if (a.origin !== location.origin || a.pathname.startsWith("/api/")) return; // these load a new page: `close` asks
      if (a.pathname === location.pathname && a.search === location.search) return;
      e.preventDefault();
      e.stopImmediatePropagation(); // one question, also when two settings aren't saved
      setLeavingTo(a.pathname + a.search + a.hash);
    };
    window.addEventListener("beforeunload", close);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", close);
      document.removeEventListener("click", click, true);
    };
  }, [when]);

  return (
    <>
      <p role="status" className="mr-auto self-center text-sm font-medium text-warning">{when ? "Not saved yet" : ""}</p>
      <AlertDialog open={leavingTo !== null} onOpenChange={(o) => !o && setLeavingTo(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>What you changed under {what} isn&apos;t saved yet.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay</AlertDialogCancel>
            <AlertDialogAction onClick={() => router.push(leavingTo!)}>Leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
