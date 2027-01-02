"use client";
// Add Courses from a Class File that names some the Student doesn't have (#256): they tick their own, check the names, and add them in one go.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import * as z from "zod";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { plural } from "@/lib/format";
import { FoundCourse, FoundCoursesAdded } from "@/shared/schemas/course";
import type { Semester } from "@/shared/schemas/semester";
import { SaveButton } from "./form";
import { ResponsiveDialog } from "./responsive-dialog";

/** `semesters`: the ones not archived. `semesterId`: the one suggested. */
export type SemesterChoice = { semesters: Semester[]; semesterId: string };

export function CoursesFromFile({ fileId, fileName, choice }: { fileId: string; fileName: string; choice: SemesterChoice }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>Add Courses</Button>
      <ResponsiveDialog open={open} onOpenChange={setOpen} title="Add Courses from this file" description={`Tick the ones you take. Found in ${fileName}, so check the names.`}>
        <PickCourses fileId={fileId} choice={choice} onDone={() => setOpen(false)} />
      </ResponsiveDialog>
    </>
  );
}

function PickCourses({ fileId, choice, onDone }: { fileId: string; choice: SemesterChoice; onDone: () => void }) {
  const router = useRouter();
  const [semesterId, setSemesterId] = useState(choice.semesterId);
  const [found, setFound] = useState<FoundCourse[] | "failed" | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [names, setNames] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let current = true;
    void apiFetch(`/class-files/${fileId}/courses?semesterId=${semesterId}`, { schema: z.array(FoundCourse) }).then((res) => {
      if (!current) return;
      setFound(res.ok ? res.data : "failed");
      if (!res.ok) toastApiError(res.error);
    });
    return () => void (current = false);
  }, [fileId, semesterId]);

  const list = Array.isArray(found) ? found : [];
  const nameOf = (c: FoundCourse) => names[c.code] ?? c.name;
  const chosen = list.filter((c) => ticked.has(c.code));
  const semester = choice.semesters.find((s) => s.id === semesterId);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    const unnamed = chosen.find((c) => !nameOf(c).trim());
    if (unnamed) return document.getElementById(`name-${unnamed.code}`)?.focus();
    if (!chosen.length) return;
    setPending(true);
    const res = await apiFetch(`/class-files/${fileId}/courses`, { method: "POST", body: { semesterId, courses: chosen.map((c) => ({ code: c.code, name: nameOf(c) })) }, schema: FoundCoursesAdded });
    setPending(false);
    if (!res.ok) return toastApiError({ ...res.error, message: Object.values(res.error.fieldErrors ?? {})[0] ?? res.error.message });
    const added = `Added ${plural(res.data.added, "Course")} to ${semester?.name}.`;
    toast.success(
      res.data.reading ? `${added} The file is being read again for their classes.`
      : semester?.isCurrent ? added
      : `${added} When it is your current Semester, ask the chat to read this file again for their classes.`,
    );
    onDone();
    router.refresh();
  }

  return (
    <form onSubmit={add} noValidate className="space-y-4 pb-4">
      <Field>
        <FieldLabel htmlFor="found-semester">Semester</FieldLabel>
        <Select value={semesterId} onValueChange={(v) => (setFound(null), setSemesterId(v))}>
          <SelectTrigger id="found-semester" className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            {choice.semesters.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      {found === null && <p role="status" className="text-sm text-muted-foreground">Looking for Courses…</p>}
      {found === "failed" && <p className="text-sm text-muted-foreground">Couldn&apos;t look in the file. Close this and try again.</p>}
      {Array.isArray(found) && !found.length && <p className="text-sm text-muted-foreground">This Semester already has every Course code in the file.</p>}
      {list.length > 0 && (
        <ul className="space-y-3" aria-label="Courses in the file">
          {list.map((c) => {
            const on = ticked.has(c.code);
            const missing = tried && on && !nameOf(c).trim();
            return (
              <li key={c.code} className="rounded-md border border-border p-3">
                <label className="-my-1 flex min-h-11 items-center gap-3 font-semibold">
                  <Checkbox
                    checked={on}
                    onCheckedChange={(v) => setTicked((t) => { const next = new Set(t); if (v === true) next.add(c.code); else next.delete(c.code); return next; })}
                  />
                  {c.code}
                </label>
                <Input
                  id={`name-${c.code}`} aria-label={`Name of ${c.code}`} placeholder="Type its name" maxLength={120} value={nameOf(c)}
                  aria-invalid={missing} aria-describedby={missing ? `name-${c.code}-error` : undefined}
                  onChange={(e) => setNames((n) => ({ ...n, [c.code]: e.target.value }))}
                />
                {missing && <FieldError id={`name-${c.code}-error`} errors={[{ message: "Enter the Course name" }]} />}
              </li>
            );
          })}
        </ul>
      )}
      {tried && list.length > 0 && !chosen.length && <FieldError errors={[{ message: "Tick at least one Course" }]} />}
      {list.length > 0 && (
        <div className="flex justify-end">
          <SaveButton pending={pending} className="max-md:w-full">{chosen.length ? `Add ${plural(chosen.length, "Course")}` : "Add Courses"}</SaveButton>
        </div>
      )}
    </form>
  );
}
