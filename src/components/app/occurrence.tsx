"use client";
// One class on one day (design-system §6.2) and its sheet (§7.4): cancel, reschedule, or edit or remove a change; and its
// Zoom link (#127) for this class or every class, the message it came from (#128), and its recording in Drive once done, or why there is none (#129).
import { usePrefs } from "./prefs";
import { ArrowRightLeft, Ban, CircleCheck, CircleDot, CircleMinus, CirclePlus, CircleX, CirclePlay, Plus, Video, VideoOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type * as z from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiFetch, type ApiError, toastApiError } from "@/lib/api-fetch";
import { COLOUR_BG } from "@/lib/course-colours";
import { formatDate, SESSION_KIND_LABEL, whyNotRecorded } from "@/lib/format";
import { OnlineLinkForm } from "@/shared/schemas/online-class";
import { ExtraForm, type Occurrence, RescheduleForm, SESSION_KINDS, SessionChange } from "@/shared/schemas/timetable";
import { applyServerError, CheckboxField, CourseField, type CourseOption, ErrorSummary, SaveButton, SelectField, TextField, useAppForm } from "./form";
import { ResponsiveDialog } from "./responsive-dialog";
import { SourceMessage } from "./auto-change-item";
import { KIND_ICON } from "./weekly-classes";
import { useNow } from "@/hooks/use-now";
import { canMark } from "@/server/domain/occurrences";
import { AttendanceButtons } from "./attendance-buttons";

const title = (o: Occurrence) => `${o.courseCode} ${SESSION_KIND_LABEL[o.kind]}`;

/**
 * Saves a change for this class. With no change yet it creates one; if another arrived meanwhile (409 with
 * existingId), it edits that one instead (AC: "the UI edits the existing change"). An existing change is PATCHed.
 */
async function saveChange(o: Occurrence, body: Record<string, unknown>): Promise<{ ok: true } | { ok: false; error: ApiError }> {
  const patch = (id: string, version: number) => apiFetch(`/session-changes/${id}`, { method: "PATCH", body: { ...body, expectedVersion: version }, schema: SessionChange });
  let res = o.sessionChangeId
    ? await patch(o.sessionChangeId, o.sessionChangeVersion!)
    : await apiFetch("/session-changes", { method: "POST", body: { ...body, classSessionId: o.classSessionId, date: o.date }, schema: SessionChange });
  if (!res.ok && res.error.existingId) {
    const current = SessionChange.safeParse(res.error.current);
    if (current.success) res = await patch(res.error.existingId, current.data.version);
  }
  return res.ok ? { ok: true } : res;
}

function RescheduleChangeForm({ o, onDone }: { o: Occurrence; onDone: () => void }) {
  const form = useAppForm(RescheduleForm, { newDate: o.date, newStart: o.startTime, newEnd: o.endTime, newLocation: o.location ?? "" });
  const { isSubmitting, errors, submitCount } = form.formState;
  async function onSubmit(v: RescheduleForm) {
    const res = await saveChange(o, { kind: o.status === "extra" ? "extra" : "reschedule", ...v });
    if (!res.ok) return applyServerError(form, res.error);
    toast.success("Saved");
    onDone();
  }
  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4 pb-4">
      <ErrorSummary errors={errors} submitCount={submitCount} labels={{ newDate: "Date", newStart: "Start", newEnd: "End" }} />
      <TextField control={form.control} name="newDate" label="Date" type="date" required />
      <TextField control={form.control} name="newStart" label="Start" type="time" required />
      <TextField control={form.control} name="newEnd" label="End" type="time" required />
      <TextField control={form.control} name="newLocation" label="Location" />
      <div className="flex justify-end">
        <SaveButton pending={isSubmitting} className="max-md:w-full">Save</SaveButton>
      </div>
    </form>
  );
}

/** Sets (or, with link null, removes) the Zoom link of this class, or of every class of its weekly class (#127). */
async function saveLink(o: Occurrence, link: string | null, every: boolean): Promise<{ ok: true } | { ok: false; error: ApiError }> {
  const body = { courseId: o.courseId, classSessionId: o.classSessionId, date: o.date, startTime: o.startTime, endTime: o.endTime, every, link };
  const res = await apiFetch("/online-classes", { method: "PUT", body });
  return res.ok ? { ok: true } : res;
}

function LinkForm({ o, onDone }: { o: Occurrence; onDone: () => void }) {
  const form = useAppForm(OnlineLinkForm, { link: o.onlineLink ?? "", every: o.onlineLinkEvery });
  const { isSubmitting, errors, submitCount } = form.formState;
  async function onSubmit(v: OnlineLinkForm) {
    const res = await saveLink(o, v.link, v.every);
    if (!res.ok) return applyServerError(form, res.error);
    toast.success("Link saved");
    onDone();
  }
  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4 pb-4">
      <ErrorSummary errors={errors} submitCount={submitCount} labels={{ link: "Zoom link" }} />
      <TextField control={form.control} name="link" label="Zoom link" type="url" required help="A meeting link, like https://zoom.us/j/1234567890" autoComplete="off" />
      {o.classSessionId && <CheckboxField control={form.control} name="every" label={`Every ${title(o)}`} />}
      <div className="flex justify-end">
        <SaveButton pending={isSubmitting} className="max-md:w-full">Save link</SaveButton>
      </div>
    </form>
  );
}

/** A class's sheet (design-system §7.4): its time and place, and the actions that fit its state. */
export function OccurrenceSheet({ o, open, onOpenChange }: { o: Occurrence; open: boolean; onOpenChange: (open: boolean) => void }) {
  const clock = useNow();
  const markable = !!clock && canMark(o, clock); // #50: also from the week grid, whose blocks open this sheet
  const { t } = usePrefs();
  const router = useRouter();
  const [mode, setMode] = useState<"view" | "reschedule" | "link" | "remove-link">("view");
  const [pending, setPending] = useState(false);
  const close = () => (onOpenChange(false), setMode("view"));
  const refresh = () => (close(), router.refresh());

  async function run(action: () => Promise<{ ok: true } | { ok: false; error: ApiError }>, done: string) {
    setPending(true);
    const res = await action();
    setPending(false);
    if (!res.ok) {
      toastApiError(res.error);
      return refresh(); // a conflict means it changed: show the latest
    }
    toast.success(done);
    refresh();
  }
  const cancel = () => run(() => saveChange(o, { kind: "cancel" }), `${title(o)} cancelled on ${formatDate(o.date)}`);
  const removeLink = (every: boolean) => run(() => saveLink(o, null, every), every ? `Link removed from every ${title(o)}` : "Link removed from this class");
  const removeChange = (done: string) =>
    run(async () => {
      const res = await apiFetch(`/session-changes/${o.sessionChangeId}?expectedVersion=${o.sessionChangeVersion}`, { method: "DELETE" });
      return res.ok ? { ok: true as const } : res;
    }, done);

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(v) => (v ? onOpenChange(true) : close())}
      title={mode === "reschedule" ? `Reschedule ${title(o)}` : mode === "link" ? `${o.onlineLink ? "Change" : "Add"} Zoom link` : mode === "remove-link" ? "Remove Zoom link" : title(o)}
      description={`${formatDate(o.date)}, ${t(o.startTime)}–${t(o.endTime)}${o.location ? ` · ${o.location}` : ""}`}
    >
      {mode === "reschedule" ? (
        <RescheduleChangeForm o={o} onDone={refresh} />
      ) : mode === "link" ? (
        <LinkForm o={o} onDone={refresh} />
      ) : mode === "remove-link" ? (
        <div className="flex flex-col gap-2 pb-4 md:flex-row md:justify-end">
          <Button variant="outline" disabled={pending} onClick={() => removeLink(false)}>This class only</Button>
          <Button variant="outline" disabled={pending} onClick={() => removeLink(true)}>Every {title(o)}</Button>
        </div>
      ) : (
        <>
        {/* #50: marking from the sheet too (the week grid's blocks are too small for buttons) */}
        {markable && (
          <div className="pb-4">
            <AttendanceButtons o={o} />
          </div>
        )}
        {/* #127: "Online class: Zoom" with Add link / Change / Remove */}
        {o.status !== "cancelled" && (
          <div className="flex flex-col gap-2 pb-4 md:flex-row md:flex-wrap md:items-center">
            <p className="flex min-h-11 flex-1 items-center gap-2 md:min-h-10">
              <Video size={20} strokeWidth={1.75} aria-hidden="true" />
              {o.onlineLink ? (
                <span>
                  Online class:{" "}
                  <a href={o.onlineLink} target="_blank" rel="noopener noreferrer" className="underline">
                    Zoom<span className="sr-only"> (opens the meeting)</span>
                  </a>
                  {o.onlineLinkEvery && <span className="text-muted-foreground"> · every week</span>}
                </span>
              ) : (
                <span className="text-muted-foreground">No online class link</span>
              )}
            </p>
            {/* Once the recorder is done with a class its link is history: the server would refuse a change */}
            {o.recordingLink || o.recordingError ? (
              o.recordingLink && <RecordingLink href={o.recordingLink} />
            ) : o.onlineLink ? (
              <>
                <Button variant="outline" onClick={() => setMode("link")}>Change link</Button>
                <Button variant="outline" disabled={pending} onClick={() => (o.onlineLinkEvery ? setMode("remove-link") : removeLink(false))}>Remove link</Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => setMode("link")}>Add link</Button>
            )}
          </div>
        )}
        {o.recordingError && (
          <div className="-mt-2 pb-4">
            <NotRecorded o={o} reason={o.recordingError} />
          </div>
        )}
        {/* #128: the group message the AI took the link from */}
        {o.status !== "cancelled" && o.onlineLink && o.onlineLinkFrom && (
          <div className="-mt-4 pb-4">
            <SourceMessage message={o.onlineLinkFrom} />
          </div>
        )}
        <div className="flex flex-col gap-2 pb-4 md:flex-row md:flex-wrap md:justify-end">
          {o.status === "normal" && (
            <>
              <Button variant="outline" disabled={pending} onClick={cancel}>Cancel this class</Button>
              <Button variant="outline" onClick={() => setMode("reschedule")}>Reschedule</Button>
            </>
          )}
          {o.status === "cancelled" && (
            <>
              <Button variant="outline" disabled={pending} onClick={() => removeChange(`${title(o)} is back on`)}>Restore class</Button>
              <Button variant="outline" onClick={() => setMode("reschedule")}>Reschedule instead</Button>
            </>
          )}
          {o.status === "rescheduled" && (
            <>
              <Button variant="outline" disabled={pending} onClick={() => removeChange(`${title(o)} is back at its usual time`)}>Restore usual time</Button>
              <Button variant="outline" onClick={() => setMode("reschedule")}>Change new time</Button>
            </>
          )}
          {o.status === "extra" && (
            <>
              <Button variant="outline" disabled={pending} onClick={() => removeChange("Extra session removed")}>Remove extra session</Button>
              <Button variant="outline" onClick={() => setMode("reschedule")}>Edit</Button>
            </>
          )}
          {o.classSessionId && (
            <Button asChild variant="ghost">
              <Link href={`/courses/${o.courseId}`}>Edit weekly class</Link>
            </Button>
          )}
        </div>
        </>
      )}
    </ResponsiveDialog>
  );
}

/** #127: the class's recording, opened in Google Drive. */
function RecordingLink({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-medium text-primary underline md:min-h-10">
      <CirclePlay size={20} strokeWidth={1.75} aria-hidden="true" />
      Recording<span className="sr-only"> (opens in Google Drive)</span>
    </a>
  );
}

/** #129: why the class wasn't recorded; with a recording, why it is only a part. */
function NotRecorded({ o, reason }: { o: Occurrence; reason: string }) {
  return (
    <p className="flex items-start gap-2 text-sm text-warning wrap-anywhere">
      <VideoOff size={20} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
      {o.recordingLink ? "Not all recorded" : "Not recorded"}: {whyNotRecorded(reason)}
    </p>
  );
}

const MARK_BADGE = {
  present: { label: "Present", Icon: CircleCheck, className: "bg-success-subtle text-success" },
  absent: { label: "Absent", Icon: CircleX, className: "bg-warning-subtle text-warning" },
  excused: { label: "Excused", Icon: CircleMinus, className: "bg-muted text-muted-foreground" },
} as const;

export function SessionItem({ o, now }: { o: Occurrence; now: boolean }) {
  const { t } = usePrefs();
  const [open, setOpen] = useState(false);
  const Icon = KIND_ICON[o.kind];
  const clock = useNow();
  const markable = !!clock && canMark(o, clock); // started and not cancelled (#50)
  const mark = markable && o.attendance ? MARK_BADGE[o.attendance] : null;
  return (
    // A column (#50): the row button, then the attendance buttons as siblings (a button can't hold buttons).
    <li className="flex min-h-14 flex-col rounded-md border border-border bg-card">
      <button type="button" onClick={() => setOpen(true)} className="flex min-w-0 flex-1 items-stretch gap-3 py-2 pr-2 pl-3 text-left">
        <span className="w-12 shrink-0 text-sm tabular-nums">
          <span className="block font-semibold">{t(o.startTime)}</span>
          <span className="block text-muted-foreground">{t(o.endTime)}</span>
        </span>
        <span aria-hidden="true" className={`w-1 shrink-0 rounded-full ${COLOUR_BG[o.colour]}`} />
        <span className="min-w-0 flex-1">
          <span className={`flex items-center gap-1 font-semibold ${o.status === "cancelled" ? "text-muted-foreground line-through" : ""}`}>
            <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
            {title(o)}
          </span>
          {/* "L3 · Group B" (#48): the place, then the Session Group of a tied class */}
          {(o.location || o.sessionGroupName) && <span className="block text-sm text-muted-foreground">{[o.location, o.sessionGroupName].filter(Boolean).join(" · ")}</span>}
          <span className="mt-1 flex flex-wrap gap-1">
            {now && (
              <Badge className="bg-primary text-primary-foreground"><CircleDot aria-hidden="true" />Now</Badge>
            )}
            {o.status === "cancelled" && (
              <Badge className="bg-muted text-muted-foreground"><Ban aria-hidden="true" />Cancelled</Badge>
            )}
            {o.status === "rescheduled" && (
              <Badge className="bg-warning-subtle text-warning">
                <ArrowRightLeft aria-hidden="true" />
                Moved from {o.originalDate === o.date ? "" : `${formatDate(o.originalDate!)}, `}{o.originalStartTime}
              </Badge>
            )}
            {o.status === "extra" && (
              <Badge className="bg-primary-subtle text-primary"><CirclePlus aria-hidden="true" />Extra session</Badge>
            )}
            {o.onlineLink && o.status !== "cancelled" && (
              <Badge className="bg-muted text-muted-foreground"><Video aria-hidden="true" />Online</Badge>
            )}
            {mark && (
              <Badge className={mark.className}><mark.Icon aria-hidden="true" />{mark.label}</Badge>
            )}
          </span>
        </span>
      </button>
      {(o.recordingLink || o.recordingError) && (
        <div className="px-3 pb-2">
          {o.recordingLink && <RecordingLink href={o.recordingLink} />}
          {o.recordingError && <NotRecorded o={o} reason={o.recordingError} />}
        </div>
      )}
      {markable && (
        <div className="px-3 pb-3">
          <AttendanceButtons o={o} />
        </div>
      )}
      <OccurrenceSheet o={o} open={open} onOpenChange={setOpen} />
    </li>
  );
}

export function AddExtraClass({ courses, date }: { courses: CourseOption[]; date: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const form = useAppForm(ExtraForm, { courseId: "", date, start: "", end: "", location: "" } as Partial<z.input<typeof ExtraForm>> as z.input<typeof ExtraForm>);
  const { isSubmitting, errors, submitCount } = form.formState;
  async function onSubmit(v: ExtraForm) {
    const res = await apiFetch("/session-changes", { method: "POST", body: { kind: "extra", ...v }, schema: SessionChange });
    if (!res.ok) return applyServerError(form, res.error);
    toast.success("Saved");
    setOpen(false);
    form.reset();
    router.refresh();
  }
  return (
    <>
      <Button variant="outline" onClick={() => (form.reset({ ...form.getValues(), date }), setOpen(true))}>
        <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
        Add extra class
      </Button>
      <ResponsiveDialog open={open} onOpenChange={setOpen} title="Add extra class">
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4 pb-4">
          <ErrorSummary errors={errors} submitCount={submitCount} labels={{ courseId: "Course", sessionKind: "Kind", date: "Date", start: "Start", end: "End" }} />
          <CourseField control={form.control} name="courseId" courses={courses} />
          <SelectField control={form.control} name="sessionKind" label="Kind" required options={SESSION_KINDS.map((k) => ({ value: k, label: SESSION_KIND_LABEL[k] }))} />
          <TextField control={form.control} name="date" label="Date" type="date" required />
          <TextField control={form.control} name="start" label="Start" type="time" required />
          <TextField control={form.control} name="end" label="End" type="time" required />
          <TextField control={form.control} name="location" label="Location" />
          <div className="flex justify-end">
            <SaveButton pending={isSubmitting} className="max-md:w-full">Add extra class</SaveButton>
          </div>
        </form>
      </ResponsiveDialog>
    </>
  );
}
