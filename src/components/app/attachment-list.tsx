"use client";
// A Note's Attachments (#57; design M2 Screens): rows that open the file in a new tab, Add Attachment with a progress
// bar, inline errors with Retry, and Delete behind a confirmation. Interface text says "Attachment", never "file".
import { EllipsisVertical, FileText, LoaderCircle, Paperclip } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { apiFetch } from "@/lib/api-fetch";
import { Attachment, UploadTicket } from "@/shared/schemas/note";

const MAX = 20 * 1024 * 1024;
const ACCEPT = ".pdf,application/pdf";
const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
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
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<{ message: string; retry?: File } | null>(null);
  const [deleting, setDeleting] = useState<Attachment | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  async function add(file: File) {
    setError(null);
    if (!/\.pdf$/i.test(file.name)) return setError({ message: "Only PDF Attachments can be added" });
    if (file.size > MAX || file.size < 1) return setError({ message: "Attachments must be 20 MB or smaller" });
    setProgress(0);
    const ticket = await apiFetch(`/notes/${noteId}/attachments`, { method: "POST", body: { fileName: file.name, sizeBytes: file.size }, schema: UploadTicket });
    if (!ticket.ok) return (setProgress(null), setError({ message: ticket.error.fieldErrors?.file ?? CONNECTION, retry: ticket.error.fieldErrors?.file ? undefined : file }));
    if (!(await put(ticket.data.uploadUrl, file, setProgress))) return (setProgress(null), setError({ message: CONNECTION, retry: file }));
    const done = await apiFetch(`/attachments/${ticket.data.attachmentId}/complete`, { method: "POST", schema: Attachment });
    setProgress(null);
    if (!done.ok) return setError({ message: done.error.fieldErrors?.file ?? CONNECTION, retry: done.error.fieldErrors?.file ? undefined : file });
    setItems((xs) => [...xs, done.data]);
    toast.success(`Added ${done.data.fileName}`);
  }

  async function remove(a: Attachment) {
    setDeleting(null);
    const res = await apiFetch(`/attachments/${a.id}`, { method: "DELETE" });
    if (!res.ok) return setError({ message: "Couldn't delete the Attachment. Try again." });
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
                <FileText size={20} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{a.fileName}</span>
                  <span className="text-sm text-muted-foreground">PDF · {size(a.sizeBytes)} · {day(a.createdAt)}</span>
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
        <p className="mt-2 text-sm text-muted-foreground">No Attachments yet. Add lecture slides or handouts as PDFs of up to 20 MB.</p>
      )}

      {progress !== null && (
        <div className="mt-3 flex items-center gap-3">
          <LoaderCircle size={20} className="animate-spin text-muted-foreground" aria-hidden="true" />
          <div role="progressbar" aria-label="Adding the Attachment" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${progress}%` }} />
          </div>
          <span className="w-10 text-right text-sm tabular-nums">{progress}%</span>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-sm bg-destructive-subtle p-3 text-sm font-medium text-destructive">
          {error.message}
          {error.retry && (
            <Button variant="outline" size="sm" className="min-h-11 md:min-h-10" onClick={() => add(error.retry!)}>Retry</Button>
          )}
        </p>
      )}

      <input ref={picker} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) void add(f);
      }} />
      <Button variant="outline" className="mt-3" onClick={() => picker.current?.click()} disabled={progress !== null}>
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
