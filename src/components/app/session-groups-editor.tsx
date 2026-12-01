"use client";
// A Course's Session Groups and the Student's own (M2, #47; design-system §7.2): chips to rename or delete, an add
// field like the Nicknames block, and "Your Session Group", which decides whose classes show everywhere.
import { Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { Course, SessionGroup, SessionGroupCreate } from "@/shared/schemas/course";
import { applyServerError, ErrorSummary, SaveButton, TextField, useAppForm } from "./form";
import { ResponsiveDialog } from "./responsive-dialog";

const NOT_PICKED = "none";

function GroupForm({ courseId, existing, onDone }: { courseId: string; existing?: SessionGroup; onDone: () => void }) {
  const form = useAppForm(SessionGroupCreate, { name: existing?.name ?? "" });
  const { isSubmitting, errors, submitCount } = form.formState;
  async function onSubmit(values: SessionGroupCreate) {
    const res = existing
      ? await apiFetch(`/session-groups/${existing.id}`, { method: "PATCH", body: values, schema: SessionGroup })
      : await apiFetch(`/courses/${courseId}/session-groups`, { method: "POST", body: values, schema: SessionGroup });
    if (!res.ok) return applyServerError(form, res.error);
    toast.success(existing ? `Renamed to ${res.data.name}` : `Added ${res.data.name}`);
    form.reset({ name: existing ? res.data.name : "" });
    onDone();
  }
  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-3">
      <ErrorSummary errors={errors} submitCount={submitCount} labels={{ name: "Name" }} />
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <TextField control={form.control} name="name" label={existing ? "Name" : "Add a Session Group"} required />
        </div>
        <SaveButton pending={isSubmitting} variant="outline">{existing ? "Rename" : "Add"}</SaveButton>
      </div>
    </form>
  );
}

export function SessionGroupsEditor({ course }: { course: Pick<Course, "id" | "code" | "sessionGroups" | "mySessionGroupId"> }) {
  const router = useRouter();
  const [open, setOpen] = useState<SessionGroup | null>(null);
  const [deleting, setDeleting] = useState(false);
  const groups = course.sessionGroups;

  async function pick(value: string) {
    const res = await apiFetch(`/courses/${course.id}`, { method: "PATCH", body: { mySessionGroupId: value === NOT_PICKED ? null : value }, schema: Course });
    if (!res.ok) return toastApiError(res.error);
    toast.success(value === NOT_PICKED ? "Showing every group's classes" : `Showing ${groups.find((g) => g.id === value)?.name}'s classes`);
    router.refresh();
  }

  async function remove(g: SessionGroup) {
    setDeleting(true);
    const res = await apiFetch(`/session-groups/${g.id}`, { method: "DELETE" });
    setDeleting(false);
    if (!res.ok) return toastApiError(res.error); // "Group B has 2 classes. Change or delete them first."
    toast.success(`Deleted ${g.name}`);
    setOpen(null);
    router.refresh();
  }

  return (
    <section aria-labelledby="groups-heading" className="rounded-md border border-border bg-card p-4 md:p-6">
      <h2 id="groups-heading" className="text-title font-semibold">Session Groups</h2>
      <p className="mt-1 text-sm text-muted-foreground">Lab or tutorial groups of {course.code}, such as &quot;Group B&quot;. Tie a class to a group on its form.</p>
      {groups.length > 0 ? (
        <ul className="mt-4 flex flex-wrap gap-2" aria-label="Session Groups">
          {groups.map((g) => (
            <li key={g.id}>
              <Button variant="outline" className="rounded-full" aria-label={`Rename or delete ${g.name}`} onClick={() => setOpen(g)}>
                <Users size={20} strokeWidth={1.75} aria-hidden="true" />
                {g.name}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">No Session Groups. Every class is for everyone.</p>
      )}
      <div className="mt-4">
        <GroupForm courseId={course.id} onDone={() => router.refresh()} />
      </div>

      {groups.length > 0 && (
        <Field className="mt-4">
          <FieldLabel htmlFor="my-session-group">Your Session Group</FieldLabel>
          <Select value={course.mySessionGroupId ?? NOT_PICKED} onValueChange={pick}>
            <SelectTrigger id="my-session-group" className="w-full" aria-describedby="my-session-group-help">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NOT_PICKED}>Not picked</SelectItem>
              {groups.map((g) => (
                <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription id="my-session-group-help">You&apos;ll see only your Session Group&apos;s classes, plus classes for everyone. Attendance marks on classes that move stop counting until they move back.</FieldDescription>
        </Field>
      )}

      <ResponsiveDialog open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open ? open.name : "Session Group"}>
        {open && (
          <div className="space-y-4 pb-4">
            <GroupForm courseId={course.id} existing={open} onDone={() => (setOpen(null), router.refresh())} />
            <Button variant="outline" className="text-destructive max-md:w-full" disabled={deleting} onClick={() => remove(open)}>Delete {open.name}</Button>
          </div>
        )}
      </ResponsiveDialog>
    </section>
  );
}

