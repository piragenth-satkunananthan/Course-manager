"use client";
// Settings → Semesters → Break Weeks and Holidays (M2, #44; design-system §7.6): no weekly class meets on them.
import { CalendarX2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { formatDate } from "@/lib/format";
import { OffDay, OffDayCreate, type Semester } from "@/shared/schemas/semester";
import { applyServerError, ErrorSummary, SaveButton, SelectField, TextField, useAppForm } from "./form";
import { ResponsiveDialog } from "./responsive-dialog";

const KIND = { holiday: "Holiday", break_week: "Break Week" } as const; // in the order the Kind select lists them
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
// Kept when the Semester's dates change later, but they do nothing outside it.
const outside = (o: OffDay, s: Semester) => o.endDate < s.startDate || o.date > s.endDate;

/** "1 Break Week · 4 Holidays" under a Semester, counting the ones that apply (inside it); nothing when none do. */
export function OffDaySummary({ semester, offDays }: { semester: Semester; offDays: OffDay[] }) {
  const applying = offDays.filter((o) => !outside(o, semester));
  const weeks = applying.filter((o) => o.kind === "break_week").length;
  const parts = [weeks && plural(weeks, "Break Week"), applying.length - weeks && plural(applying.length - weeks, "Holiday")].filter(Boolean);
  return parts.length ? <p className="text-sm text-muted-foreground">{parts.join(" · ")}</p> : null;
}

function AddOffDay({ semesterId }: { semesterId: string }) {
  const router = useRouter();
  const form = useAppForm(OffDayCreate, { kind: "holiday", date: "", name: "" });
  const { isSubmitting, errors, submitCount } = form.formState;
  const breakWeek = form.watch("kind") === "break_week";

  async function onSubmit(values: OffDayCreate) {
    const res = await apiFetch(`/semesters/${semesterId}/off-days`, { method: "POST", body: values, schema: OffDay });
    if (!res.ok) return applyServerError(form, res.error);
    toast.success(`${KIND[res.data.kind]} added`);
    form.reset({ kind: values.kind, date: "", name: "" });
    router.refresh();
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4 border-t border-border pt-4">
      <h3 className="text-heading font-semibold">Add a Break Week or Holiday</h3>
      <ErrorSummary errors={errors} submitCount={submitCount} labels={{ kind: "Kind", date: "Date", name: "Name" }} />
      <SelectField control={form.control} name="kind" label="Kind" required options={Object.entries(KIND).map(([value, label]) => ({ value, label }))} />
      <TextField control={form.control} name="date" label="Date" type="date" required help={breakWeek ? "Any day in that week" : undefined} />
      <TextField control={form.control} name="name" label="Name" help="For example Medin Poya" />
      <div className="flex justify-end">
        <SaveButton pending={isSubmitting} className="max-md:w-full">
          Add
        </SaveButton>
      </div>
    </form>
  );
}

export function OffDaysDialog({ semester, offDays, open, onOpenChange }: { semester: Semester; offDays: OffDay[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const label = (o: OffDay) => o.name ?? `${KIND[o.kind]} ${formatDate(o.date)}`;

  async function remove(o: OffDay) {
    const res = await apiFetch(`/off-days/${o.id}`, { method: "DELETE" });
    if (!res.ok) return toastApiError(res.error);
    toast.success(`${label(o)} deleted`);
    router.refresh();
  }

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange} title="Break Weeks and Holidays" description={`No weekly class of ${semester.name} meets on these days.`}>
      <div className="space-y-4 pb-4">
        {offDays.length === 0 ? (
          <p className="text-muted-foreground">No Break Weeks or Holidays yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {offDays.map((o) => (
              <li key={o.id} className="flex min-h-14 items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="tabular-nums">
                    {o.kind === "break_week" ? `${formatDate(o.date)} – ${formatDate(o.endDate)}` : formatDate(o.date)} · {KIND[o.kind]}
                    {o.name && ` · ${o.name}`}
                  </p>
                  {outside(o, semester) && (
                    <p className="flex items-center gap-1 text-sm text-muted-foreground">
                      <CalendarX2 size={16} strokeWidth={1.75} aria-hidden="true" />
                      Outside the Semester
                    </p>
                  )}
                </div>
                <Button variant="ghost" size="icon" aria-label={`Delete ${label(o)}`} title="Delete" onClick={() => remove(o)}>
                  <Trash2 size={20} strokeWidth={1.75} aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <AddOffDay semesterId={semester.id} />
      </div>
    </ResponsiveDialog>
  );
}
