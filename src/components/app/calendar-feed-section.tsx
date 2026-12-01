"use client";
// Settings → Calendar Feed (#60; design M2 Setup and extras): a private link to the timetable and open Deadlines,
// shown once when made; Reset and Turn off both confirm first.
import { CircleCheck, Copy, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { CalendarFeed, CalendarFeedLink } from "@/shared/schemas/calendar-feed";

const when = (iso: string, withTime: boolean) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Colombo", day: "numeric", month: "short", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(new Date(iso));

export function CalendarFeedSection({ initial }: { initial: CalendarFeed }) {
  const router = useRouter();
  const [link, setLink] = useState<CalendarFeedLink | null>(null);
  const [dialog, setDialog] = useState<"reset" | "off" | null>(null);
  const [pending, setPending] = useState(false);

  async function make() {
    setPending(true);
    const res = await apiFetch("/calendar-feed", { method: "POST", schema: CalendarFeedLink });
    setPending(false);
    setDialog(null);
    if (!res.ok) return toastApiError(res.error);
    setLink(res.data);
    router.refresh();
  }
  async function off() {
    const res = await apiFetch("/calendar-feed", { method: "DELETE" });
    setDialog(null);
    if (!res.ok) return toastApiError(res.error);
    setLink(null);
    toast.success("Calendar Feed turned off");
    router.refresh();
  }
  async function copy() {
    await navigator.clipboard.writeText(link!.url).then(() => toast.success("Copied"), () => toast.error("Couldn't copy. Select the link and copy it."));
  }

  return (
    <section id="calendar-feed" aria-labelledby="calendar-feed-heading" className="scroll-mt-4 rounded-md border border-border bg-card p-4 md:p-6">
      <h2 id="calendar-feed-heading" className="text-title font-semibold">Calendar Feed</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        See your classes and Deadlines in Google Calendar or another calendar app. Course codes, class times, places and Deadline titles will be stored by that calendar app.
      </p>
      {link && (
        <div className="mt-4 space-y-3">
          <label htmlFor="calendar-feed-url" className="text-sm font-medium">Your calendar link</label>
          <Input id="calendar-feed-url" readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} className="font-mono text-sm" />
          <Button variant="outline" onClick={copy}>
            <Copy size={20} strokeWidth={1.75} aria-hidden="true" />
            Copy link
          </Button>
          <p className="flex gap-2 rounded-sm bg-warning-subtle p-3 text-sm text-warning">
            <TriangleAlert size={20} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
            Anyone with this link can see your timetable. You won&apos;t see the full link again.
          </p>
          <p className="text-sm text-muted-foreground">
            Google Calendar: Other calendars → From URL, then paste the link. Google can take up to a day to show changes; your emails are still your reminders.
          </p>
        </div>
      )}
      {initial.active ? (
        <>
          <p className="mt-4 flex items-center gap-2 text-sm">
            <CircleCheck size={20} strokeWidth={1.75} aria-hidden="true" className="text-success" />
            On · made {when(initial.createdAt!, false)} · {initial.lastUsedAt ? `last fetched ${when(initial.lastUsedAt, true)}` : "not fetched yet"}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setDialog("reset")}>Reset link</Button>
            <Button variant="outline" onClick={() => setDialog("off")}>Turn off</Button>
          </div>
        </>
      ) : (
        <Button variant="outline" className="mt-4" onClick={make} disabled={pending}>Create calendar link</Button>
      )}

      <AlertDialog open={dialog === "reset"} onOpenChange={(o) => !o && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset the calendar link?</AlertDialogTitle>
            <AlertDialogDescription>The old link stops working now. Add the new link to your calendar app.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button onClick={make} disabled={pending}>Reset link</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={dialog === "off"} onOpenChange={(o) => !o && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Turn off the Calendar Feed?</AlertDialogTitle>
            <AlertDialogDescription>Your calendar app will stop showing classes and Deadlines.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={off}>Turn off</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
