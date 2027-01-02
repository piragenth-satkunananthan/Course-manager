"use client";
// Settings → Weekly review (#269): on or off, its day and its time.
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import * as z from "zod";
import { apiFetch } from "@/lib/api-fetch";
import { WEEKDAYS } from "@/lib/format";
import type { WeeklyReviewSettings } from "@/shared/schemas/settings";
import { applyServerError, CheckboxField, ErrorSummary, SaveButton, SelectField, useAppForm } from "./form";
import { Unsaved } from "./unsaved";

const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const Form = z.object({ on: z.boolean(), day: z.string(), time: z.string() });
type Form = z.infer<typeof Form>;
const toForm = (w: WeeklyReviewSettings): Form => ({ ...w, day: String(w.day) });

export function WeeklyReviewSection({ initial }: { initial: WeeklyReviewSettings }) {
  const router = useRouter();
  const form = useAppForm(Form, toForm(initial));
  const { errors, submitCount, isSubmitting, isDirty } = form.formState;
  async function save(f: Form) {
    const res = await apiFetch<{ weeklyReview: WeeklyReviewSettings }>("/settings", { method: "PATCH", body: { weeklyReview: { ...f, day: Number(f.day) } } });
    if (!res.ok) return applyServerError(form, res.error);
    form.reset(toForm(res.data.weeklyReview));
    toast.success("Weekly review saved");
    router.refresh();
  }
  return (
    <section id="weekly-review" aria-labelledby="weekly-review-heading" className="scroll-mt-4 rounded-md border border-border bg-card p-4 md:p-6">
      <h2 id="weekly-review-heading" className="text-title font-semibold">Weekly review</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        One email a week, also on the Dashboard: what happened last week, what is coming, and what needs attention. AI writes a few sentences on top, so Course codes, titles, dates and counts go to NVIDIA. Nothing is sent in a week with nothing to say.
      </p>
      <form onSubmit={form.handleSubmit(save)} noValidate className="mt-4 space-y-4">
        <ErrorSummary errors={errors} submitCount={submitCount} labels={{ day: "Day", time: "Time" }} />
        <CheckboxField control={form.control} name="on" label="Send me a weekly review" />
        <div className="grid gap-4 md:grid-cols-2">
          <SelectField control={form.control} name="day" label="Day" options={WEEKDAYS.map((d, i) => ({ value: String(i + 1), label: d }))} />
          <SelectField control={form.control} name="time" label="Time" options={TIMES.map((t) => ({ value: t, label: t }))} />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Unsaved when={isDirty} what="Weekly review" />
          <SaveButton pending={isSubmitting} className="max-md:w-full">Save weekly review</SaveButton>
        </div>
      </form>
    </section>
  );
}
