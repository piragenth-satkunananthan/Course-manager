"use client";
// Settings → Semesters: list, create, edit, set current, archive, and each one's Break Weeks and Holidays (design-system §7.6).
import { Archive, CircleCheck, EllipsisVertical, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { formatDate } from "@/lib/format";
import { type OffDay, Semester, SemesterCreate } from "@/shared/schemas/semester";
import { applyServerError, ErrorSummary, SaveButton, TextField, useAppForm } from "./form";
import { OffDaysDialog, OffDaySummary } from "./off-days-dialog";
import { ResponsiveDialog } from "./responsive-dialog";

const range = (s: Semester) => `${formatDate(s.startDate, { weekday: false, year: true })} – ${formatDate(s.endDate, { weekday: false, year: true })}`;

/** Adds a Semester, or edits `semester` (its name and dates; design §7). */
function SemesterForm({ semester, onDone }: { semester?: Semester; onDone: () => void }) {
  const form = useAppForm(SemesterCreate, { name: semester?.name ?? "", startDate: semester?.startDate ?? "", endDate: semester?.endDate ?? "" });
  const { isSubmitting, errors, submitCount } = form.formState;

  async function onSubmit(values: SemesterCreate) {
    const res = semester
      ? await apiFetch(`/semesters/${semester.id}`, { method: "PATCH", body: { ...values, expectedVersion: semester.version }, schema: Semester })
      : await apiFetch("/semesters", { method: "POST", body: values, schema: Semester });
    if (!res.ok) return applyServerError(form, res.error);
    toast.success("Saved");
    onDone();
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4 pb-4">
      <ErrorSummary errors={errors} submitCount={submitCount} labels={{ name: "Name", startDate: "Start date", endDate: "End date" }} />
      <TextField control={form.control} name="name" label="Name" required help='For example "Year 2 · Semester 1"' />
      <TextField control={form.control} name="startDate" label="Start date" type="date" required help="Changing the start date renumbers the Teaching Weeks. Attendance marks on classes that move stop counting until they move back." />
      <TextField control={form.control} name="endDate" label="End date" type="date" required help="Weekly classes repeat until this date" />
      <div className="flex justify-end">
        <SaveButton pending={isSubmitting} className="max-md:w-full">
          {semester ? "Save" : "Add Semester"}
        </SaveButton>
      </div>
    </form>
  );
}

/** `inSettings` adds "Set up a new Semester" (#63), which starts the setup wizard again at step 1. */
export function SemesterManager({ semesters, offDays, inSettings }: { semesters: Semester[]; offDays: OffDay[]; inSettings?: boolean }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [archiving, setArchiving] = useState<Semester | null>(null);
  const [editing, setEditing] = useState<Semester | null>(null);
  const [offDaysSemester, setOffDaysSemester] = useState<Semester | null>(null);
  const offDaysFor = (s: Semester) => offDays.filter((o) => o.semesterId === s.id);

  async function act(path: string, done: string) {
    const res = await apiFetch(path, { method: "POST", schema: Semester });
    if (!res.ok) return toastApiError(res.error);
    toast.success(done);
    router.refresh();
  }

  async function setUpNew() {
    const res = await apiFetch("/settings", { method: "PATCH", body: { setupStep: 1 } });
    if (!res.ok) return toastApiError(res.error);
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load, so the browser asks when a setting above isn't saved (#242)
    window.location.assign("/setup?step=1");
  }

  return (
    <section id="semesters" aria-labelledby="semesters-heading" className="scroll-mt-4 rounded-md border border-border bg-card p-4 md:p-6">
      <div className="flex items-center justify-between gap-2">
        <h2 id="semesters-heading" className="text-title font-semibold">Semesters</h2>
        <Button variant="outline" onClick={() => setAdding(true)}>
          <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
          Add Semester
        </Button>
      </div>

      {semesters.length === 0 ? (
        <p className="mt-4 text-muted-foreground">No Semesters yet. Add the one you&apos;re in now; weekly classes repeat between its dates.</p>
      ) : (
        <ul className="mt-4 divide-y divide-border">
          {semesters.map((s) => (
            <li key={s.id} className="flex min-h-14 items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{s.name}</p>
                <p className="text-sm text-muted-foreground tabular-nums">{range(s)}</p>
                <OffDaySummary semester={s} offDays={offDaysFor(s)} />
              </div>
              {s.isCurrent && (
                <Badge className="bg-primary-subtle text-primary">
                  <CircleCheck aria-hidden="true" />
                  Current
                </Badge>
              )}
              {s.archivedAt && (
                <Badge variant="secondary" className="text-muted-foreground">
                  <Archive aria-hidden="true" />
                  Archived
                </Badge>
              )}
              {!s.archivedAt && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={`Actions for ${s.name}`} title="Actions">
                      <EllipsisVertical size={20} strokeWidth={1.75} aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {!s.isCurrent && <DropdownMenuItem onSelect={() => act(`/semesters/${s.id}/set-current`, `${s.name} is now current`)}>Set as current</DropdownMenuItem>}
                    <DropdownMenuItem onSelect={() => setEditing(s)}>Edit</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setOffDaysSemester(s)}>Break Weeks and Holidays</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setArchiving(s)}>Archive</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          ))}
        </ul>
      )}

      <ResponsiveDialog open={adding} onOpenChange={setAdding} title="Add Semester">
        <SemesterForm onDone={() => (setAdding(false), router.refresh())} />
      </ResponsiveDialog>
      <ResponsiveDialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} title={`Edit ${editing?.name ?? "Semester"}`}>
        {editing && <SemesterForm key={editing.id} semester={editing} onDone={() => (setEditing(null), router.refresh())} />}
      </ResponsiveDialog>

      {offDaysSemester && <OffDaysDialog semester={offDaysSemester} offDays={offDaysFor(offDaysSemester)} open onOpenChange={(o) => !o && setOffDaysSemester(null)} />}

      <AlertDialog open={!!archiving} onOpenChange={(o) => !o && setArchiving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {archiving?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its Courses leave the dashboard and stay available. Stored WhatsApp message text from this Semester is erased. This can&apos;t be undone.
              {archiving?.isCurrent && " It's your current Semester, so your Class Group stops being read. Set the new Semester as current first: the Class Group moves to it."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => archiving && act(`/semesters/${archiving.id}/archive`, `${archiving.name} archived`)}>Archive</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {inSettings && semesters.length > 0 && (
        <div className="mt-4 border-t border-border pt-4">
          <Button variant="outline" onClick={setUpNew}>Set up a new Semester</Button>
          <p className="mt-1 text-sm text-muted-foreground">Walks you through the new Semester, its Courses, classes, Deadlines and WhatsApp groups.</p>
        </div>
      )}
    </section>
  );
}
