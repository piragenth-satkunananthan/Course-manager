import { Activity as ActivityIcon, CircleAlert, FileCheck, FileWarning, Hourglass, Mail, CirclePlay, RotateCcw, TriangleAlert, VideoOff } from "lucide-react";
import Link from "next/link";
import { AutoChangeItem, ClassFileActions, ClassFileItem } from "@/components/app/auto-change-item";
import { ChatChange } from "@/components/app/chat-change";
import { PossiblyMissedItem, UnknownCourseItem } from "@/components/app/check-these-items";
import { EmptyState } from "@/components/app/empty-state";
import { Segmented } from "@/components/app/segmented";
import { listActivity } from "@/server/data/activity";
import { listCourseOptions, listCourses } from "@/server/data/courses";
import { listSemesters } from "@/server/data/semesters";
import { todayIn } from "@/server/domain/time";
import { requireStudentId } from "@/server/session";
import { type ActivityFilter, ActivityQuery } from "@/shared/schemas/activity";

/** Each event kind's icon, and where it leads (design §3 activity_event; #22). The server writes the sentence. */
const EVENTS: Record<string, { icon: typeof CircleAlert; href?: (p: Record<string, unknown>) => string | null; external?: string; quiet?: boolean }> = {
  ai_output_rejected: { icon: TriangleAlert },
  ai_overflow: { icon: TriangleAlert },
  change_kept: { icon: CircleAlert },
  alert: { icon: Mail },
  stuck_messages: { icon: Hourglass },
  file_saved: { icon: FileCheck, href: (p) => `/courses/${String(p.courseId)}/notes/${String(p.noteId)}`, quiet: true },
  file_failed: { icon: FileWarning },
  recording_done: { icon: CirclePlay, href: (p) => String(p.driveLink), external: "opens in Google Drive", quiet: true },
  recording_failed: {
    icon: VideoOff,
    href: (p) => (p.driveLink ? String(p.driveLink) : null), // the part that was saved
    external: "opens in Google Drive",
  },
  message_reread: { icon: RotateCcw, quiet: true },
  file_unread: { icon: FileWarning },
  storage_full: { icon: FileWarning },
  file_too_large: { icon: FileWarning },
};
const FILTERS: { value: ActivityFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "changes", label: "Changes" },
  { value: "attention", label: "Needs attention" },
];
const href = (filter: ActivityFilter, cursor?: string) => {
  const q = new URLSearchParams();
  if (filter !== "all") q.set("filter", filter);
  if (cursor) q.set("cursor", cursor);
  return `/activity${q.size ? `?${q}` : ""}`;
};
const EMPTY: Record<ActivityFilter, string> = {
  all: "Changes the AI makes from your WhatsApp groups will show here, each with Undo.",
  changes: "No Auto Changes yet. Changes the AI makes from your WhatsApp groups show here, each with Undo.",
  attention: "Nothing needs your attention. Possibly missed messages, Unknown Courses and problems show here.",
};

// The Activity Log (design-system §7.7): Auto Changes (with Undo batch), Possibly Missed messages, Unknown Courses and
// events, with filter chips (#22); and what the Student changed through the Assistant (#145).
export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ cursor?: string; filter?: string }> }) {
  const studentId = await requireStudentId();
  const q = ActivityQuery.safeParse(await searchParams);
  const filter: ActivityFilter = (q.success && q.data.filter) || "all";
  const [{ items, nextCursor }, options, semesters] = await Promise.all([listActivity(studentId, q.success ? q.data.cursor : undefined, filter), listCourseOptions(studentId), listSemesters(studentId)]);
  const current = semesters.find((s) => s.isCurrent && !s.archivedAt) ?? null;
  const data = { options, current, currentCourses: current ? await listCourses(studentId, { semesterId: current.id }) : [] };
  // For Courses from a file (#256): the current Semester, or the next one once it has ended.
  const open = semesters.filter((s) => !s.archivedAt);
  const today = todayIn();
  const next = open.filter((s) => s.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  const suggested = current && current.endDate >= today ? current : (next ?? current ?? open[0]);
  const choice = suggested ? { semesters: open, semesterId: suggested.id } : null;
  return (
    <>
      <h1 className="text-2xl font-bold md:text-display">Activity</h1>
      <div className="mt-4">
        <Segmented label="Show" variant="chips" value={filter} options={FILTERS.map((f) => ({ ...f, href: href(f.value) }))} />
      </div>
      {items.length === 0 ? (
        <EmptyState icon={ActivityIcon}>{EMPTY[filter]}</EmptyState>
      ) : (
        <ul className="mt-4 space-y-2" aria-label="Activity">
          {items.map((i) =>
            i.type === "auto_change" ? (
              <AutoChangeItem key={i.id} item={i} batchUndo />
            ) : i.type === "chat_change" ? (
              <ChatChange key={i.id} item={i} inLog />
            ) : i.type === "class_file" ? (
              <ClassFileItem key={i.id} item={i} semesters={choice} />
            ) : i.type === "possibly_missed" ? (
              <PossiblyMissedItem key={i.inboxMessageId} item={i} data={data} />
            ) : i.type === "unknown_course" ? (
              <UnknownCourseItem key={i.id} item={i} data={data} />
            ) : (
              <EventItem key={i.id} kind={i.kind} payload={i.payload} text={i.text} />
            ),
          )}
        </ul>
      )}
      {nextCursor && (
        <Link href={href(filter, nextCursor)} className="mt-4 inline-flex min-h-11 items-center font-semibold text-primary underline md:min-h-10">
          Show older
        </Link>
      )}
    </>
  );
}

function EventItem({ kind, payload, text }: { kind: string; payload: Record<string, unknown>; text?: string }) {
  const e = EVENTS[kind];
  const Icon = e?.icon ?? CircleAlert;
  const to = e?.href?.(payload);
  // A Class File that couldn't be read is still stored, so the Student can check it (#138).
  const fileId = kind === "file_unread" && typeof payload.fileId === "string" ? payload.fileId : null;
  return (
    <li className="flex flex-wrap items-start gap-2 rounded-md border border-border bg-card p-3 text-sm wrap-anywhere">
      <Icon size={20} strokeWidth={1.75} aria-hidden="true" className={`shrink-0 ${e?.quiet ? "text-muted-foreground" : "text-warning"}`} />
      {to && e?.external ? (
        <a href={to} target="_blank" rel="noopener noreferrer" className="-my-3 flex min-h-11 min-w-0 items-center font-medium text-primary underline">
          {text}
          <span className="sr-only"> ({e.external})</span>
        </a>
      ) : to ? (
        <Link href={to} className="-my-3 flex min-h-11 min-w-0 items-center font-medium text-primary underline">{text}</Link>
      ) : (
        <span className="min-w-0 flex-1">{text}</span>
      )}
      {fileId && <span className="flex w-full flex-wrap justify-end gap-2"><ClassFileActions fileId={fileId} fileName={String(payload.fileName)} /></span>}
    </li>
  );
}
