"use client";
// The Course page's weekly Class Sessions: add, edit, delete (design-system §7.2).
import { usePrefs } from "./prefs";
import { FlaskConical, Plus, Presentation, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type * as z from "zod";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { formatDate, SESSION_KIND_LABEL, WEEKDAYS } from "@/lib/format";
import type { SessionGroup } from "@/shared/schemas/course";
import { ClassSession, ClassSessionCreate, SESSION_KINDS } from "@/shared/schemas/timetable";
import { useSave } from "./assessment-forms";
import { applyServerError, ErrorSummary, SaveButton, SelectField, TextField, useAppForm } from "./form";
import { ResponsiveDialog } from "./responsive-dialog";

export const KIND_ICON = { lecture: Presentation, tutorial: Users, lab: FlaskConical } as const;
const kindOptions = SESSION_KINDS.map((k) => ({ value: k, label: SESSION_KIND_LABEL[k] }));
const dayOptions = WEEKDAYS.map((d, i) => ({ value: String(i + 1), label: d }));
const EVERYONE = "everyone"; // the class form's "Everyone" (#47); a Select item can't be empty
const repeatOptions = [{ value: "1", label: "Every week" }, { value: "2", label: "Every 2 weeks" }];
/** "Every 2 weeks from week 2", "From week 3", or nothing for a class every week from week 1 (#46). */
const rhythm = (s: Pick<ClassSession, "repeatEveryWeeks" | "startsWeek">) =>
  s.repeatEveryWeeks === 2 ? `Every 2 weeks from week ${s.startsWeek}` : s.startsWeek > 1 ? `From week ${s.startsWeek}` : null;
const day = (d: string) => formatDate(d, { weekday: false });
/** "from 5 Jan", "until 4 Jan" or both, for a class that doesn't run the whole Semester (#136). */
const dateRange = (s: Pick<ClassSession, "effectiveFrom" | "effectiveUntil">) =>
  s.effectiveFrom && s.effectiveUntil && s.effectiveUntil < s.effectiveFrom ? "replaced before it started" : [s.effectiveFrom && `from ${day(s.effectiveFrom)}`, s.effectiveUntil && `until ${day(s.effectiveUntil)}`].filter(Boolean).join(" ");

const classValues = (s?: ClassSession) => ({
  kind: s?.kind, weekday: s ? String(s.weekday) : undefined, startTime: s?.startTime ?? "", endTime: s?.endTime ?? "", location: s?.location ?? "",
  repeatEveryWeeks: String(s?.repeatEveryWeeks ?? 1), startsWeek: String(s?.startsWeek ?? 1), sessionGroupId: s?.sessionGroupId ?? EVERYONE,
}) as z.input<typeof ClassSessionCreate>;

function ClassSessionForm({ courseId, existing, groups, onDone }: { courseId: string; existing?: ClassSession; groups: SessionGroup[]; onDone: () => void }) {
  const form = useAppForm(ClassSessionCreate, classValues(existing));
  const save = useSave("/class-sessions", ClassSession, existing, (s) => form.reset(classValues(s)), `/courses/${courseId}/class-sessions`);
  const { isSubmitting, errors, submitCount } = form.formState;
  async function onSubmit(values: ClassSessionCreate) {
    const res = await save(values);
    if (res.ok) return (toast.success("Saved"), onDone());
    if (res.error) applyServerError(form, res.error);
  }
  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4 pb-4">
      <ErrorSummary errors={errors} submitCount={submitCount} labels={{ kind: "Kind", weekday: "Day", startTime: "Start", endTime: "End", repeatEveryWeeks: "Repeats", startsWeek: "Starts in week", sessionGroupId: "Session Group" }} />
      <SelectField control={form.control} name="kind" label="Kind" options={kindOptions} required />
      <SelectField control={form.control} name="weekday" label="Day" options={dayOptions} required />
      <TextField control={form.control} name="startTime" label="Start" type="time" required />
      <TextField control={form.control} name="endTime" label="End" type="time" required />
      <TextField control={form.control} name="location" label="Location" help="For example Hall B2" />
      <SelectField control={form.control} name="repeatEveryWeeks" label="Repeats" options={repeatOptions} required />
      <TextField control={form.control} name="startsWeek" label="Starts in week" type="number" required help="Week 1 is the first teaching week of the Semester" />
      {/* #47: shown only when the Course has groups; "Everyone" is a class for every group. */}
      {groups.length > 0 && (
        <SelectField control={form.control} name="sessionGroupId" label="Session Group" options={[{ value: EVERYONE, label: "Everyone" }, ...groups.map((g) => ({ value: g.id, label: g.name }))]} />
      )}
      <div className="flex justify-end">
        <SaveButton pending={isSubmitting} className="max-md:w-full">Save class</SaveButton>
      </div>
    </form>
  );
}

/** `inSetup`: one box per Course on the page, so the Course is the heading (#240). */
export function WeeklyClasses({ courseId, code, name, sessions, groups, myGroupId, inSetup = false }: { courseId: string; code: string; name: string; inSetup?: boolean; sessions: ClassSession[]; groups: SessionGroup[]; myGroupId: string | null }) {
  const groupName = (id: string | null) => groups.find((g) => g.id === id)?.name ?? null;
  const { t } = usePrefs();
  const router = useRouter();
  const [editing, setEditing] = useState<ClassSession | "new" | null>(null);
  const [deleting, setDeleting] = useState<ClassSession | null>(null);
  const done = () => (setEditing(null), router.refresh());
  const describe = (s: ClassSession, t: (hhmm: string) => string) => `${WEEKDAYS[s.weekday - 1]} ${t(s.startTime)}–${t(s.endTime)} ${SESSION_KIND_LABEL[s.kind]}`;

  async function remove() {
    const s = deleting!;
    const res = await apiFetch(`/class-sessions/${s.id}?expectedVersion=${s.version}`, { method: "DELETE" });
    setDeleting(null);
    if (!res.ok) return (toastApiError(res.error), router.refresh());
    toast.success(`Deleted ${describe(s, t)}`);
    router.refresh();
  }

  return (
    <section aria-labelledby={`classes-${courseId}`} className="rounded-md border border-border bg-card p-4 md:p-6">
      <div className="flex items-center justify-between gap-2">
        <h2 id={`classes-${courseId}`} className="min-w-0 text-title font-semibold wrap-anywhere">{inSetup ? `${code} ${name}` : "Weekly classes"}</h2>
        <Button variant="outline" onClick={() => setEditing("new")} aria-label={inSetup ? `Add class to ${code}` : undefined}>
          <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
          Add class
        </Button>
      </div>
      {sessions.length === 0 ? (
        <p className="mt-4 text-muted-foreground">No weekly classes yet. Add each Lecture, Tutorial and Lab once; they repeat every week of the Semester.</p>
      ) : (
        <ul className="mt-4 divide-y divide-border" aria-label={`${code} weekly classes`}>
          {sessions.map((s) => {
            const Icon = KIND_ICON[s.kind];
            // #48: another group's class stays listed, so it can be edited, but muted and labelled (never colour alone).
            const other = !!myGroupId && !!s.sessionGroupId && s.sessionGroupId !== myGroupId;
            return (
              <li key={s.id} className="flex min-h-14 items-center gap-3 py-2">
                <Icon size={20} strokeWidth={1.75} aria-hidden="true" className="text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className={`block font-semibold tabular-nums ${other ? "text-muted-foreground" : ""}`}>{describe(s, t)}</span>
                  {(s.location || rhythm(s) || dateRange(s) || s.sessionGroupId) && (
                    <span className="block text-sm text-muted-foreground">{[rhythm(s), dateRange(s), s.location, groupName(s.sessionGroupId)].filter(Boolean).join(" · ")}</span>
                  )}
                  {other && (
                    <Badge variant="secondary" className="mt-1 text-muted-foreground">
                      <Users aria-hidden="true" />
                      Other Session Group
                    </Badge>
                  )}
                </span>
                <Button variant="ghost" onClick={() => setEditing(s)} aria-label={`Edit ${describe(s, t)}`}>Edit</Button>
                <Button variant="ghost" onClick={() => setDeleting(s)} aria-label={`Delete ${describe(s, t)}`}>Delete</Button>
              </li>
            );
          })}
        </ul>
      )}
      <ResponsiveDialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)} title={editing === "new" ? "Add weekly class" : "Edit weekly class"} description={`${code} ${name}`}>
        {editing && <ClassSessionForm courseId={courseId} existing={editing === "new" ? undefined : editing} groups={groups} onDone={done} />}
      </ResponsiveDialog>
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting && describe(deleting, t)}?</AlertDialogTitle>
            <AlertDialogDescription>Every week of it leaves the timetable, with any changes to single classes. Its attendance marks are deleted too. This can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={remove}>Delete class</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
