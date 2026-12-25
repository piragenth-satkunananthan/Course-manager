// The sentence of each event in the Activity Log (design §3 activity_event; #22). The server writes it (#199), so an app
// from before a kind was added can show it too.
import { formatDate, formatDuration, plural, SESSION_KIND_LABEL, whyNotRecorded } from "@/lib/format";
import type { RereadResult } from "@/shared/schemas/activity";

const n = (v: unknown) => (typeof v === "number" ? v : null);
const recorded = (p: Record<string, unknown>) => `${String(p.courseCode)} ${p.kind ? SESSION_KIND_LABEL[p.kind as keyof typeof SESSION_KIND_LABEL].toLowerCase() : "class"}`;

/** One sentence on what came of it; the same in the chat and the Activity Log. */
export function rereadSays(r: RereadResult) {
  if (r.failed) return "It couldn't be read. Check it yourself.";
  const kept = r.kept ? ` ${plural(r.kept, "earlier change was", "earlier changes were")} left alone.` : "";
  if (!r.undone && !r.made) return `Read again: nothing to change.${kept}`;
  return `Read again: ${plural(r.undone, "earlier change", "earlier changes")} undone, ${plural(r.made, "change", "changes")} made.${kept}`;
}

const TEXT: Record<string, (p: Record<string, unknown>) => string> = {
  ai_output_rejected: () => "The AI couldn't read a batch of messages. They're flagged for you to check.",
  ai_overflow: (p) => `One batch asked for ${String(p.notApplied)} more changes than allowed; those weren't applied and are flagged.`,
  change_kept: (p) => `A message was deleted, but "${String(p.summary)}" was kept: ${String(p.reason).toLowerCase()}.`,
  alert: (p) => `Alert emailed: ${String(p.cause).replaceAll("_", " ")}.`,
  stuck_messages: (p) => `${n(p.count) === null ? "Some messages" : `${n(p.count)} messages`} waited too long for the AI. They're retried, and flagged if they can't be read.`,
  file_saved: (p) => `Saved ${String(p.fileName)} to ${String(p.courseCode)}`,
  file_failed: (p) => `Couldn't save "${String(p.fileName)}". Get it from the group.`,
  recording_done: (p) => `Recorded ${recorded(p)} ${n(p.durationSeconds) ? `(${formatDuration(n(p.durationSeconds)!)}) ` : ""}to Drive`,
  recording_failed: (p) => `Couldn't record ${recorded(p)} on ${formatDate(String(p.date))}: ${whyNotRecorded(String(p.reason))}`,
  message_reread: (p) => `${String(p.what).replace(/^./, (c) => c.toUpperCase())}. ${rereadSays(p as RereadResult)}`,
  file_unread: (p) => `Couldn't read ${String(p.fileName)}. Check it yourself.`,
  storage_full: () => "Attachments are full (3 GB), so files from groups aren't being saved.",
  file_too_large: (p) => `${p.fileName ? `"${String(p.fileName)}"` : "A file"} is over 20 MB, so it wasn't saved. Get it from the group.`,
};
export const eventText = (kind: string, p: Record<string, unknown>): string => TEXT[kind]?.(p) ?? kind.replaceAll("_", " ");
