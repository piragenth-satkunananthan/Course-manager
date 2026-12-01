"use client";
// Settings → Your data (#61): Export my data saves one JSON file. fetch, not a plain link, so an error shows as a toast
// instead of being saved as the file.
import { Download, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function DataSection() {
  const [pending, setPending] = useState(false);
  async function download() {
    setPending(true);
    try {
      const res = await fetch("/api/v1/export");
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        return void toast.error(body?.error?.message ?? "Couldn't export your data. Try again.");
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "course-manager-export.json";
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }
  return (
    <section id="data" aria-labelledby="data-heading" className="scroll-mt-4 rounded-md border border-border bg-card p-4 md:p-6">
      <h2 id="data-heading" className="text-title font-semibold">Your data</h2>
      <Button variant="outline" className="mt-4" onClick={download} disabled={pending}>
        {pending ? <LoaderCircle size={20} className="animate-spin" aria-hidden="true" /> : <Download size={20} strokeWidth={1.75} aria-hidden="true" />}
        Export my data
      </Button>
      <p className="mt-2 text-sm text-muted-foreground">
        Semesters, Courses, classes, Assignments, Exams, Attendance, Notes, linked groups and the Activity Log, as one JSON file. WhatsApp messages aren&apos;t included. The file isn&apos;t encrypted on your device.
      </p>
    </section>
  );
}
