"use client";
// Add Note (#55): the one primary button on a Course's Notes; a Title, then the new Note opens.
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-fetch";
import { Note, NoteCreate } from "@/shared/schemas/note";
import { applyServerError, ErrorSummary, SaveButton, TextField, useAppForm } from "./form";
import { ResponsiveDialog } from "./responsive-dialog";

export function AddNote({ courseId, code }: { courseId: string; code: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const form = useAppForm(NoteCreate, { title: "" });
  const { isSubmitting, errors, submitCount } = form.formState;

  async function add(values: NoteCreate) {
    const res = await apiFetch(`/courses/${courseId}/notes`, { method: "POST", body: values, schema: Note });
    if (!res.ok) return applyServerError(form, res.error);
    router.push(`/courses/${courseId}/notes/${res.data.id}`);
  }

  return (
    <>
      <Button onClick={() => (form.reset(), setOpen(true))} className="w-full md:w-auto">
        <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
        Add Note
      </Button>
      <ResponsiveDialog open={open} onOpenChange={setOpen} title={`Add a Note to ${code}`}>
        <form onSubmit={form.handleSubmit(add)} noValidate className="grid gap-4 pb-4">
          <ErrorSummary errors={errors} submitCount={submitCount} labels={{ title: "Title" }} />
          <TextField control={form.control} name="title" label="Title" required />
          <SaveButton pending={isSubmitting}>Add Note</SaveButton>
        </form>
      </ResponsiveDialog>
    </>
  );
}
