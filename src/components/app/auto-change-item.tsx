"use client";
// One Auto Change (design-system §6.5): summary, risk badge, source message, and Undo or the reason it's blocked;
// when its batch made several changes still in place, Undo batch too (#22).
import { ArrowRightLeft, Ban, CalendarClock, CircleCheck, FileText, LoaderCircle, Sparkles, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { formatDate, plural } from "@/lib/format";
import { instantToLocal } from "@/server/domain/time";
import { BatchUndoResult, type ClassFileItem as ClassFile, AutoChangeItem as Item } from "@/shared/schemas/activity";
import { CoursesFromFile, type SemesterChoice } from "./courses-from-file";

const when = (iso: string) => {
  const l = instantToLocal(new Date(iso));
  return `${formatDate(l.date)}, ${l.time}`;
};

/** `batchUndo`: offer Undo batch (the Activity Log, #22); the dashboard's copies keep only Undo. `inFile`: listed under its Class File. */
export function AutoChangeItem({ item, batchUndo = false, inFile = false }: { item: Item; batchUndo?: boolean; inFile?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function undo() {
    setPending(true);
    const res = await apiFetch(`/auto-changes/${item.id}/undo`, { method: "POST", schema: Item });
    setPending(false);
    if (!res.ok) {
      toastApiError(res.error);
      return router.refresh(); // blocked meanwhile: show why
    }
    toast.success(`Undone: ${item.summary}`);
    router.refresh();
  }

  const reasonId = `undo-reason-${item.id}`;
  return (
    <li className="rounded-md border border-border bg-card p-3 wrap-anywhere">
      <p className="flex items-start gap-2 font-semibold">
        <Sparkles size={20} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />
        <span className={item.undoneAt ? "text-muted-foreground line-through" : ""}>{item.summary}</span>
      </p>
      <div className="mt-1 flex flex-wrap gap-1">
        {item.risk === "moved_later" && <Badge className="bg-warning-subtle text-warning"><ArrowRightLeft aria-hidden="true" />Moved later</Badge>}
        {item.risk === "cancelled" && <Badge className="bg-warning-subtle text-warning"><Ban aria-hidden="true" />Cancelled</Badge>}
        {item.risk === "timetable" && <Badge className="bg-warning-subtle text-warning"><CalendarClock aria-hidden="true" />Timetable changed</Badge>}
        {item.undoneAt && <Badge variant="secondary" className="text-muted-foreground"><CircleCheck aria-hidden="true" />Undone</Badge>}
      </div>
      {!inFile && item.sources.map((s, i) => (
        <SourceMessage key={i} message={s} />
      ))}
      {!item.undoneAt && (
        <div className="mt-2 flex flex-col items-end gap-1">
          <div className="flex flex-wrap justify-end gap-2">
            {batchUndo && item.batchOpen > 1 && <UndoBatch batchId={item.batchId} open={item.batchOpen} label={`Undo batch (${item.batchOpen})`} from="batch" />}
            <Button variant="outline" onClick={undo} disabled={!item.canUndo || pending} aria-describedby={item.canUndo ? undefined : reasonId}>
              <Undo2 size={20} strokeWidth={1.75} aria-hidden="true" />
              Undo
            </Button>
          </div>
          {!item.canUndo && item.undoBlockedReason && (
            <p id={reasonId} className="text-sm text-muted-foreground">{item.undoBlockedReason}</p>
          )}
        </div>
      )}
    </li>
  );
}

/** Undoes everything a batch changed, after asking: `open` is how many changes are still in place. */
function UndoBatch({ batchId, open, label, from }: { batchId: string; open: number; label: string; from: "batch" | "file" }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  async function undoBatch() {
    setPending(true);
    const res = await apiFetch(`/ai-batches/${batchId}/undo`, { method: "POST", schema: BatchUndoResult });
    setPending(false);
    setConfirming(false);
    if (!res.ok) return toastApiError(res.error);
    const { undone, skipped } = res.data;
    const message = `Undid ${plural(undone.length, "change")}${skipped.length ? `; skipped ${skipped.length}` : ""}`;
    const why = skipped.map((s) => `${s.summary}: ${s.reason}`).join(". ");
    // The usual 5-second toast (design-system §5): skipped changes also keep their reason under their own Undo.
    if (skipped.length) toast.warning(message, { description: why });
    else toast.success(message);
    router.refresh();
  }

  return (
    <>
      <Button variant="ghost" onClick={() => setConfirming(true)} disabled={pending}>{label}</Button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Undo all {open} changes from this {from}?</AlertDialogTitle>
            <AlertDialogDescription>
              They came from the same {from === "file" ? "file" : "messages"}. Newest first, each is undone unless something changed it since; you&apos;ll see which were skipped and why.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button onClick={undoBatch} disabled={pending}>
              {pending && <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />}
              Undo {plural(open, "change")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Open file and Delete file (#138), for a Class File that is still stored. */
export function ClassFileActions({ fileId, fileName }: { fileId: string; fileName: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  async function remove() {
    setPending(true);
    const res = await apiFetch(`/class-files/${fileId}`, { method: "DELETE" });
    setPending(false);
    setConfirming(false);
    if (!res.ok) return toastApiError(res.error);
    toast.success("File deleted");
    router.refresh();
  }
  return (
    <>
      <Button variant="ghost" onClick={() => setConfirming(true)} disabled={pending}>Delete file</Button>
      <Button variant="outline" asChild>
        <a href={`/api/v1/class-files/${fileId}/file`} target="_blank" rel="noopener">Open file</a>
      </Button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {fileName}?</AlertDialogTitle>
            <AlertDialogDescription>The file is erased from Course-manager for good. It stays in the WhatsApp group, and changes made from it stay too.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={remove} disabled={pending}>
              {pending && <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />}
              Delete file
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** A Class File the AI read (#134): what came of it, with Open file, Delete file and Undo all. */
export function ClassFileItem({ item, semesters }: { item: ClassFile; semesters: SemesterChoice | null }) {
  const open = item.changes.filter((c) => !c.undoneAt).length;
  const found = item.changes.length ? plural(item.changes.length, "change") : "nothing to change";
  return (
    <li className="rounded-md border border-border bg-card p-3 wrap-anywhere">
      <p className="flex items-start gap-2">
        <FileText size={20} strokeWidth={1.75} aria-hidden="true" className={`mt-0.5 shrink-0 ${item.changes.length ? "text-primary" : "text-muted-foreground"}`} />
        <span className={item.changes.length ? "font-semibold" : "text-sm"}>
          Read {item.fileName}: {found}{item.otherRows > 0 && `, ${plural(item.otherRows, "row")} for other Courses`}
        </span>
      </p>
      {item.changes[0]?.sources.map((s, i) => <SourceMessage key={i} message={s} />)}
      {item.truncated && <p className="mt-1 text-sm text-muted-foreground">The file is long, so only its first part was read. Check the rest yourself.</p>}
      {!!item.newCourses && <p className="mt-1 text-sm text-muted-foreground">It names {plural(item.newCourses, "Course")} you didn&apos;t have when it was read.</p>}
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        {open > 1 && <UndoBatch batchId={item.changes[0]!.batchId} open={open} label="Undo all" from="file" />}
        {item.fileId && !!item.newCourses && semesters && <CoursesFromFile fileId={item.fileId} fileName={item.fileName} choice={semesters} />}
        {item.fileId && <ClassFileActions fileId={item.fileId} fileName={item.fileName} />}
      </div>
      {item.changes.length > 0 && (
        <ul className="mt-2 space-y-2" aria-label={`Changes from ${item.fileName}`}>
          {item.changes.map((c) => <AutoChangeItem key={c.id} item={c} inFile />)}
        </ul>
      )}
    </li>
  );
}

/** A WhatsApp message in the Activity Log: group, sender, time, and its text clamped to two lines with Show more. */
export function SourceMessage({ message: s }: { message: Item["sources"][number] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="mt-2 text-sm">
      <p className="text-muted-foreground">
        From {s.groupSubject}
        {s.senderName ? ` · ${s.senderName}` : ""} · {when(s.sentAt)}
      </p>
      {s.text && (
        <>
          <blockquote className={`mt-1 border-l-2 border-border pl-2 ${expanded ? "" : "line-clamp-2"}`}>&ldquo;{s.text}&rdquo;</blockquote>
          {s.text.length > 120 && (
            <button type="button" onClick={() => setExpanded(!expanded)} className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline md:min-h-10">
              {expanded ? "Show less" : "Show more"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
