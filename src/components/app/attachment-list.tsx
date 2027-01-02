"use client";
// A Note's Attachments (#57, #58; design M2 Screens): rows that open the file in a new tab, Add Attachment for one or
// several files (added one after another, each with its own progress bar and error with Retry; one failure doesn't stop
// the others), and Delete behind a confirmation. Interface text says "Attachment", never "file".
import { EllipsisVertical, FileSpreadsheet, FileText, Image, LoaderCircle, Paperclip, Presentation, type LucideIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { apiFetch } from "@/lib/api-fetch";
import { ACCEPT, attachmentKind, type KindLabel, labelForType, NOT_ALLOWED_MESSAGE, sizeLabel } from "@/shared/attachment-kinds";
import { Attachment, UploadTicket } from "@/shared/schemas/note";

const MAX = 20 * 1024 * 1024;
const ICON: Record<KindLabel, LucideIcon> = { PDF: FileText, Word: FileText, Excel: FileSpreadsheet, PowerPoint: Presentation, Photo: Image };
type Job = { key: number; file: File; progress: number | null; error: string | null; retry: boolean };
let nextKey = 0;
const QUESTIONS = { waiting: "waiting to be read for questions", ready: "ready for questions", partly: "ready for questions, first part only", no: "can't be read for questions" };
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Colombo", day: "numeric", month: "short" }).format(new Date(iso));
const CONNECTION = "Couldn't add the Attachment. Check your connection and try again.";

/** PUT straight to Blob storage with XMLHttpRequest, because fetch can't report upload progress. */
function put(url: string, file: File, onProgress: (p: number) => void) {
  return new Promise<boolean>((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("x-ms-blob-type", "BlockBlob");
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((100 * e.loaded) / e.total));
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    xhr.send(file);
  });
}

export function AttachmentList({ noteId, initial }: { noteId: string; initial: Attachment[] }) {
  const [items, setItems] = useState(initial);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Attachment | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const queue = useRef<Job[]>([]);
  const update = (key: number, patch: Partial<Job>) => setJobs((js) => js.map((j) => (j.key === key ? { ...j, ...patch } : j)));

  /** One file: ask, send, complete. Returns an error message, or null when it was added. */
  async function send(job: Job): Promise<{ error: string; retry: boolean } | null> {
    const { file, key } = job;
    if (!attachmentKind(file.name)) return { error: NOT_ALLOWED_MESSAGE, retry: false };
    if (file.size > MAX || file.size < 1) return { error: "Attachments must be 20 MB or smaller", retry: false };
    update(key, { progress: 0, error: null });
    const ticket = await apiFetch(`/notes/${noteId}/attachments`, { method: "POST", body: { fileName: file.name, sizeBytes: file.size }, schema: UploadTicket });
    if (!ticket.ok) return { error: ticket.error.fieldErrors?.file ?? CONNECTION, retry: !ticket.error.fieldErrors?.file };
    if (!(await put(ticket.data.uploadUrl, file, (p) => update(key, { progress: p })))) return { error: CONNECTION, retry: true };
    const done = await apiFetch(`/attachments/${ticket.data.attachmentId}/complete`, { method: "POST", schema: Attachment });
    if (!done.ok) return { error: done.error.fieldErrors?.file ?? CONNECTION, retry: !done.error.fieldErrors?.file };
    setItems((xs) => [...xs, done.data]);
    return null;
  }

  /** Works through the queue one file at a time; a failure stays on its row and the next file goes on. */
  async function drain() {
    if (busy.current) return;
    busy.current = true;
    for (let job = queue.current.shift(); job; job = queue.current.shift()) {
      const failed = await send(job);
      if (failed) {
        update(job.key, { progress: null, ...failed });
        continue;
      }
      const done = job.key;
      setJobs((js) => js.filter((j) => j.key !== done)); // the new row is the confirmation: a toast would cover it on phones
    }
    busy.current = false;
  }

  function add(files: File[]) {
    const fresh = files.map((file) => ({ key: nextKey++, file, progress: null, error: null, retry: false }));
    setJobs((js) => [...js, ...fresh]);
    queue.current.push(...fresh);
    void drain();
  }

  function retry(job: Job) {
    update(job.key, { error: null });
    queue.current.push(job);
    void drain();
  }

  async function remove(a: Attachment) {
    setDeleting(null);
    const res = await apiFetch(`/attachments/${a.id}`, { method: "DELETE" });
    if (!res.ok) return setError("Couldn't delete the Attachment. Try again.");
    setItems((xs) => xs.filter((x) => x.id !== a.id));
    toast.success(`Deleted ${a.fileName}`);
  }

  return (
    <section aria-labelledby="attachments-heading" className="mt-6">
      <h2 id="attachments-heading" className="text-title font-semibold">Attachments</h2>
      {items.length > 0 ? (
        <ul className="mt-3 divide-y divide-border rounded-md border border-border bg-card">
          {items.map((a) => (
            <li key={a.id} className="flex items-center gap-1 pr-1">
              <a href={`/api/v1/attachments/${a.id}/file`} target="_blank" rel="noopener" className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-2 hover:bg-muted">
                {(() => {
                  const Icon = ICON[labelForType(a.contentType)];
                  return <Icon size={20} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-muted-foreground" />;
                })()}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{a.fileName}</span>
                  <span className="text-sm text-muted-foreground">{labelForType(a.contentType)} · {sizeLabel(a.sizeBytes)} · {day(a.createdAt)}{a.from && ` · from ${a.from}`}{a.questions && ` · ${QUESTIONS[a.questions]}`}</span>
                </span>
              </a>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-11" aria-label={`Actions for ${a.fileName}`} title="Actions">
                    <EllipsisVertical size={20} strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(a)}>Delete</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">No Attachments yet. Add PDFs, Word, Excel or PowerPoint files, or photos, up to 20 MB each.</p>
      )}

      {jobs.length > 0 && (
        <ul aria-label="Attachments being added" className="mt-3 space-y-2">
          {jobs.map((j) => (
            <li key={j.key} className="rounded-md border border-border bg-card p-3">
              <p className="truncate text-sm font-medium">{j.file.name}</p>
              {j.error ? (
                <p role="alert" className="mt-1 flex flex-wrap items-center gap-2 text-sm font-medium text-destructive">
                  {j.error}
                  {j.retry && <Button variant="outline" size="sm" className="min-h-11 md:min-h-10" onClick={() => retry(j)}>Retry</Button>}
                  <Button variant="ghost" size="sm" className="min-h-11 md:min-h-10" onClick={() => setJobs((js) => js.filter((x) => x.key !== j.key))}>Dismiss</Button>
                </p>
              ) : (
                <div className="mt-2 flex items-center gap-3">
                  <LoaderCircle size={20} className="animate-spin text-muted-foreground" aria-hidden="true" />
                  <div role="progressbar" aria-label={`Adding ${j.file.name}`} aria-valuenow={j.progress ?? 0} aria-valuemin={0} aria-valuemax={100} className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-primary transition-[width]" style={{ width: `${j.progress ?? 0}%` }} />
                  </div>
                  <span className="w-10 text-right text-sm tabular-nums">{j.progress === null ? "…" : `${j.progress}%`}</span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-3 rounded-sm bg-destructive-subtle p-3 text-sm font-medium text-destructive">{error}</p>}

      <input ref={picker} type="file" multiple accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = "";
        if (files.length) add(files);
      }} />
      <Button variant="outline" className="mt-3" onClick={() => picker.current?.click()}>
        <Paperclip size={20} strokeWidth={1.75} aria-hidden="true" />
        Add Attachment
      </Button>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.fileName}?</AlertDialogTitle>
            <AlertDialogDescription>The Attachment is deleted. It can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={() => deleting && remove(deleting)}>Delete</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
