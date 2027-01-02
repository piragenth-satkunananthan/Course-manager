"use client";
// Pausing Auto Changes (#15): the switch in Settings → WhatsApp (design-system §7.6) and the paused banner's Resume
// (§6.10). Off means paused: messages keep queuing and nothing is changed. Below it, the switch that lets the AI read
// files from the Class Group (#134).
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { Settings, type SettingsUpdate } from "@/shared/schemas/settings";

/** Saves one switch, then refreshes the page so the banner and the switch follow the server. */
function useSaveSwitch() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const save = (body: SettingsUpdate, done: string, before?: () => void) =>
    startTransition(async () => {
      before?.();
      const res = await apiFetch("/settings", { method: "PATCH", body, schema: Settings });
      if (!res.ok) {
        toastApiError(res.error);
        return;
      }
      toast.success(done);
      router.refresh();
    });
  return [save, pending] as const;
}
const pause = (paused: boolean) => [{ autoChangesPaused: paused }, paused ? "Auto Changes paused" : "Auto Changes resumed"] as const;

export function AutoChangesSwitch({ paused }: { paused: boolean }) {
  const [save, pending] = useSaveSwitch();
  // Shows the new position while saving; afterwards it follows `paused` from the server (so a Resume elsewhere shows).
  const [on, setOn] = useOptimistic(!paused);
  return (
    <div className="mt-4 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-4">
        <label htmlFor="auto-changes" className="font-semibold">Auto Changes</label>
        <Switch id="auto-changes" checked={on} onCheckedChange={(next) => save(...pause(!next), () => setOn(next))} disabled={pending} aria-describedby="auto-changes-help" />
      </div>
      <p id="auto-changes-help" className="mt-1 text-sm text-muted-foreground">
        {on ? "On: the AI applies changes from your linked groups, each with Undo." : "Paused: messages keep arriving and wait. Nothing is changed until you turn this back on."}
      </p>
    </div>
  );
}

/** Off until the Student turns it on: the class must be told first (design class-files.md, "Before it goes live"). */
export function ReadClassFilesSwitch({ reading }: { reading: boolean }) {
  const [save, pending] = useSaveSwitch();
  const [on, setOn] = useOptimistic(reading);
  return (
    <div className="mt-4 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-4">
        <label htmlFor="read-class-files" className="font-semibold">Read files from the Class Group</label>
        <Switch id="read-class-files" checked={on} onCheckedChange={(next) => save({ readClassFiles: next }, next ? "Files from the Class Group will be read" : "Files from the Class Group are no longer read", () => setOn(next))} disabled={pending} aria-describedby="read-class-files-help" />
      </div>
      <p id="read-class-files-help" className="mt-1 text-sm text-muted-foreground">
        {on ? "On: " : "Off. Tell your class before you turn this on: "}PDF, Word and Excel files posted in the Class Group, marks lists included, are read by an AI service (NVIDIA) and kept until the Semester is archived.
      </p>
    </div>
  );
}

/** Off until the Student turns it on, because it says what leaves for NVIDIA (#259, S3). */
export function AskLectureFilesSwitch({ asking }: { asking: boolean }) {
  const [save, pending] = useSaveSwitch();
  const [on, setOn] = useOptimistic(asking);
  return (
    <div className="mt-6 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-4">
        <label htmlFor="ask-lecture-files" className="font-semibold">Answer questions from my lecture files</label>
        <Switch id="ask-lecture-files" checked={on} onCheckedChange={(next) => save({ askLectureFiles: next }, next ? "Your lecture files will be read" : "The text of your lecture files is erased", () => setOn(next))} disabled={pending} aria-describedby="ask-lecture-files-help" />
      </div>
      <p id="ask-lecture-files-help" className="mt-1 text-sm text-muted-foreground">
        {on ? "On: " : "Off. When on: "}the chat answers from the PDF, Word (.docx) and PowerPoint (.pptx) Attachments on your Notes, and names the page. Only the pages that match your question go to an AI service (NVIDIA). Scans and photos can&apos;t be read.
      </p>
    </div>
  );
}

export function ResumeButton() {
  const [save, pending] = useSaveSwitch();
  return (
    <button type="button" disabled={pending} onClick={() => save(...pause(false))} className="inline-flex min-h-11 items-center font-semibold underline md:min-h-10">
      Resume
    </button>
  );
}
