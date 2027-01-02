"use client";
// One Deadline in a list (design-system §6.1), its detail sheet (§7.3), and the one-tap Submit checkbox.
import { FileText, GraduationCap, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { RadioGroup as RadioPrimitive } from "radix-ui";
import { toast } from "sonner";
import * as z from "zod";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { COLOUR_BG } from "@/lib/course-colours";
import { deadlineBadge } from "@/lib/deadline-date";
import { dueLine, formatDate } from "@/lib/format";
import { AutoChangeItem as Change } from "@/shared/schemas/activity";
import { Assignment, ASSIGNMENT_STATUSES } from "@/shared/schemas/assignment";

/** The one place a status is changed from the UI: the Submit checkbox and the status selector. */
async function putStatus(id: string, title: string, status: Assignment["status"] | "unsubmitted") {
  const res = await apiFetch(`/assignments/${id}/status`, { method: "PUT", body: { status }, schema: Assignment });
  if (!res.ok) return (toastApiError(res.error), false);
  toast.success(status === "submitted" ? `Marked ${title} submitted` : status === "unsubmitted" ? `${title} is no longer submitted` : `${title} is ${STATUS_LABEL[status].toLowerCase()}`);
  return true;
}
import type { Deadline } from "@/shared/schemas/dashboard";
import type { Exam } from "@/shared/schemas/exam";
import { AssignmentForm, ExamForm } from "./assessment-forms";
import { AssignmentSteps } from "./assignment-steps";
import { AutoChangeItem } from "./auto-change-item";
import type { CourseOption } from "./form";
import { usePrefs } from "./prefs";
import { ResponsiveDialog } from "./responsive-dialog";
import type { TimeFormat } from "@/server/domain/defaults";
import { StatusBadge } from "./status-badge";

const STATUS_LABEL = { todo: "To do", in_progress: "In progress", submitted: "Submitted" } as const;

function whenLine(d: Deadline, today: string, tf: TimeFormat) {
  if (d.type === "assignment") return dueLine(d.item.dueDate, d.item.dueTime, today, "Due", "time not announced", tf);
  return d.item.date ? dueLine(d.item.date, d.item.startTime, today, "On", "time TBA", tf) : "Date TBA";
}

type Props = { deadline: Deadline; overdue?: boolean; today: string; tomorrow: string; courses: CourseOption[] };

export function DeadlineItem({ deadline: d, overdue = false, today, tomorrow, courses }: Props) {
  const { timeFormat } = usePrefs();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const badge = deadlineBadge(d, overdue, today, tomorrow);
  const submitted = d.type === "assignment" && d.item.status === "submitted";

  const [pending, setPending] = useState(false);
  async function toggleSubmitted(checked: boolean) {
    setPending(true);
    // Unticking restores the status it had before it was submitted (To do or In progress).
    // On a failure too: the item may be gone or changed (deleted elsewhere), so the list shows what's true now.
    await putStatus(d.item.id, d.item.title, checked ? "submitted" : "unsubmitted");
    router.refresh();
    setPending(false);
  }

  return (
    <li id={`${d.type}-${d.item.id}`} className="flex min-h-14 scroll-mt-4 items-stretch gap-2 rounded-md border border-border bg-card target:ring-2 target:ring-ring">
      <span aria-hidden="true" className={`w-1 shrink-0 rounded-l-md ${COLOUR_BG[d.item.courseColour]}`} />
      <button type="button" onClick={() => setOpen(true)} className="min-w-0 flex-1 py-2 text-left">
        <span className="flex items-center gap-1 text-sm text-muted-foreground">
          {d.type === "assignment" ? <FileText size={16} aria-hidden="true" /> : <GraduationCap size={16} aria-hidden="true" />}
          {d.item.courseCode} · {d.type === "assignment" ? "Assignment" : "Exam"}
        </span>
        <span className={`block font-semibold ${submitted ? "text-muted-foreground" : ""}`}>{d.item.title}</span>
        <span className="block text-sm text-muted-foreground tabular-nums">{whenLine(d, today, timeFormat)}</span>
        {badge && <span className="mt-1 block"><StatusBadge kind={badge} /></span>}
      </button>
      {d.type === "assignment" && (
        <label className="flex w-11 shrink-0 items-center justify-center" title="Mark submitted">
          <Checkbox checked={submitted} disabled={pending} onCheckedChange={(v) => toggleSubmitted(v === true)} aria-label={`Mark ${d.item.title} submitted`} />
        </label>
      )}
      <DeadlineDetail deadline={d} open={open} onOpenChange={setOpen} today={today} courses={courses} />
    </li>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return value ? (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </div>
  ) : null;
}

/** What WhatsApp changed on it, with the messages, read when the window opens (#241). */
function WhatsAppChanges({ entityId }: { entityId: string }) {
  const [changes, setChanges] = useState<Change[] | "failed">([]);
  useEffect(() => {
    let here = true;
    void apiFetch(`/auto-changes?entityId=${entityId}`, { schema: z.array(Change) }).then((res) => here && setChanges(res.ok ? res.data : "failed"));
    return () => void (here = false);
  }, [entityId]);
  if (changes === "failed") return <p className="text-sm text-muted-foreground">Couldn&apos;t load what WhatsApp changed. Open this again to retry.</p>;
  if (!changes.length) return null;
  return (
    <div>
      <p id={`changes-${entityId}`} className="text-sm text-muted-foreground">Changes from WhatsApp</p>
      <ul aria-labelledby={`changes-${entityId}`} className="mt-1 space-y-2">
        {changes.map((c) => <AutoChangeItem key={c.id} item={c} />)}
      </ul>
    </div>
  );
}

export function DeadlineDetail({ deadline: d, open, onOpenChange, today, courses }: { deadline: Deadline; open: boolean; onOpenChange: (o: boolean) => void; today: string; courses: CourseOption[] }) {
  const { timeFormat } = usePrefs();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pending, setPending] = useState(false);
  const kind = d.type === "assignment" ? "Assignment" : "Exam";
  const submitted = d.type === "assignment" && d.item.status === "submitted";
  const path = d.type === "assignment" ? "assignments" : "exams";
  const close = () => (onOpenChange(false), setEditing(false));

  async function setStatus(status: Assignment["status"]) {
    setPending(true);
    if (await putStatus(d.item.id, d.item.title, status)) router.refresh();
    setPending(false);
  }

  async function remove() {
    setPending(true);
    const res = await apiFetch(`/${path}/${d.item.id}?expectedVersion=${d.item.version}`, { method: "DELETE" });
    setPending(false);
    setDeleting(false);
    if (!res.ok) {
      toastApiError(res.error);
      return router.refresh(); // a conflict means it changed: show the latest
    }
    toast.success(`Deleted ${d.item.title}`);
    close();
    router.refresh();
  }

  return (
    <>
      <ResponsiveDialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())} title={editing ? `Edit ${kind}` : d.item.title} description={`${d.item.courseCode} · ${kind}`}>
        {editing ? (
          d.type === "assignment" ? (
            <AssignmentForm courses={courses} existing={d.item} onDone={() => (close(), router.refresh())} />
          ) : (
            <ExamForm courses={courses} existing={d.item as Exam} onDone={() => (close(), router.refresh())} />
          )
        ) : (
          <div className="space-y-4 pb-4">
            <dl className="space-y-3">
              <Row label="When" value={whenLine(d, today, timeFormat)} />
              {d.type === "assignment" ? (
                <>
                  <Row label="Where to submit" value={d.item.submitWhere} />
                  <Row label="Group work" value={d.item.isGroupWork ? "Yes" : null} />
                  <Row label="Description" value={d.item.description} />
                  <Row label="Submitted" value={d.item.submittedAt && formatDate(d.item.submittedAt.slice(0, 10))} />
                </>
              ) : (
                <>
                  <Row label="Kind" value={d.item.kindLabel} />
                  <Row label="Location" value={d.item.location} />
                  <Row label="Topics" value={d.item.topics} />
                </>
              )}
              <Row label="Source" value={d.item.source === "manual" ? "Added by you" : "From WhatsApp"} />
            </dl>
            <WhatsAppChanges key={d.item.version} entityId={d.item.id} />
            {d.type === "assignment" && <AssignmentSteps assignmentId={d.item.id} dueDate={d.item.dueDate} today={today} submitted={submitted} />}
            {d.type === "assignment" && (
              <div>
                <p id={`status-${d.item.id}`} className="text-sm font-medium">Status</p>
                <RadioPrimitive.Root
                  aria-labelledby={`status-${d.item.id}`}
                  value={d.item.status}
                  onValueChange={(v) => setStatus(v as Assignment["status"])}
                  disabled={pending}
                  className="mt-1 grid grid-cols-3 rounded-md border border-input p-1"
                >
                  {ASSIGNMENT_STATUSES.map((s) => (
                    <RadioPrimitive.Item
                      key={s}
                      value={s}
                      className="min-h-11 rounded-sm px-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 data-[state=checked]:bg-primary-subtle data-[state=checked]:text-primary"
                    >
                      {STATUS_LABEL[s]}
                    </RadioPrimitive.Item>
                  ))}
                </RadioPrimitive.Root>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeleting(true)}>Delete</Button>
              <Button onClick={() => setEditing(true)}>Edit</Button>
            </div>
          </div>
        )}
      </ResponsiveDialog>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {d.item.title}?</AlertDialogTitle>
            <AlertDialogDescription>Its reminders stop. This can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={remove} disabled={pending}>
              {pending && <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />}
              Delete {kind}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
