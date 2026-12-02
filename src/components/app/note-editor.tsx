"use client";
// A Note (#55; design M2 Notes, screens): the title as the page's h1, a toolbar of the five formats, autosave with a
// status line, and the "changed on another device" banner (an exception to U7: a reload would lose your typing).
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Code, EllipsisVertical, Heading2, Link2, List } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { createAutosave, type SaveResult, type Status } from "@/lib/autosave";
import { LINK_PROTOCOLS, type Note, toStoredDoc } from "@/shared/schemas/note";
import { AttachmentList } from "./attachment-list";
import { ResponsiveDialog } from "./responsive-dialog";

const STATUS: Record<Status["kind"], (s: Status) => string> = {
  idle: () => "",
  saving: () => "Saving…",
  saved: (s) => `Saved ${(s as { at: Date }).at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`,
  retrying: () => "Couldn't save. Retrying…",
  conflict: () => "Not saved",
  refused: (s) => `Couldn't save: ${(s as { message: string }).message}`,
};

// Fixed for the page's life: if these change between renders, Tiptap re-applies its options, which redraws the text
// and drops keystrokes not yet read from the page (a status change while typing lost words).
const EXTENSIONS = [StarterKit.configure({ heading: { levels: [2, 3] }, link: { openOnClick: false, autolink: true } })];
const EDITOR_PROPS = { attributes: { "aria-label": "Note text", class: "note-text min-h-64 rounded-md border border-input bg-card p-4 focus-visible:outline-2 focus-visible:outline-ring" } };

async function save(id: string, d: object, keepalive: boolean): Promise<SaveResult> {
  try {
    const res = await fetch(`/api/v1/notes/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(d), keepalive });
    const json = await res.json().catch(() => null);
    if (res.ok) return { ok: true, version: json.version };
    if (res.status === 409) return { ok: false, conflict: json?.error?.current };
    if (res.status === 400) return { ok: false, refused: json?.error?.fieldErrors?.body ?? json?.error?.fieldErrors?.title ?? json?.error?.message ?? "the server refused it" };
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

export function NoteEditor({ note, listHref }: { note: Note; listHref: string }) {
  const router = useRouter();
  const [title, setTitle] = useState(note.title);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [other, setOther] = useState<Note | null>(null);
  const [dialog, setDialog] = useState<"link" | "load" | "delete" | null>(null);
  const autosave = useRef<ReturnType<typeof createAutosave>>(null);
  autosave.current ??= createAutosave({ version: note.version, save: (d, k) => save(note.id, d, k), onStatus: setStatus, onConflict: (c) => setOther(c as Note) });

  const editor = useEditor({
    extensions: EXTENSIONS,
    content: note.body as object,
    immediatelyRender: false,
    editorProps: EDITOR_PROPS,
    onUpdate: ({ editor }) => autosave.current?.change({ body: toStoredDoc(editor.getJSON()) }),
  });
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) => ({ heading: !!e?.isActive("heading"), bold: !!e?.isActive("bold"), list: !!e?.isActive("bulletList"), link: !!e?.isActive("link"), code: !!e?.isActive("codeBlock") }),
  });

  useEffect(() => {
    const a = autosave.current!;
    const hidden = () => document.visibilityState === "hidden" && a.hidden();
    const leave = (e: BeforeUnloadEvent) => a.leaveWarning() && e.preventDefault();
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("beforeunload", leave);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("beforeunload", leave);
      // Leaving within the app: send what's waiting now. Not stop(): a larger Note still saves when its timer fires, and
      // StrictMode's test unmount in dev must leave autosave working.
      a.hidden();
    };
  }, []);

  function changeTitle(v: string) {
    setTitle(v);
    if (v.trim()) autosave.current?.change({ title: v.trim() });
  }

  function keepMine() {
    if (!other || !editor) return;
    autosave.current!.change({ title: title.trim() || other.title, body: toStoredDoc(editor.getJSON()) });
    autosave.current!.resume(other.version, true);
    setOther(null);
  }

  function loadOther() {
    if (!other || !editor) return;
    editor.commands.setContent(other.body as object, { emitUpdate: false });
    setTitle(other.title);
    autosave.current!.resume(other.version, false);
    setOther(null);
    setDialog(null);
  }

  async function remove() {
    const res = await apiFetch(`/notes/${note.id}`, { method: "DELETE" });
    if (!res.ok) return toastApiError(res.error);
    autosave.current!.stop();
    toast.success(`"${title}" deleted`);
    router.push(listHref);
    router.refresh();
  }

  // A click keeps focus in the text (Tiptap's focus() only returns it a frame later, and the first letters typed would
  // be lost); keyboard users still reach the buttons with Tab.
  const tool = (label: string, Icon: typeof Bold, pressed: boolean, run: () => void) => (
    <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={label} title={label} aria-pressed={pressed} onClick={run} disabled={!editor} onMouseDown={(e) => e.preventDefault()}>
      <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
    </Button>
  );

  return (
    <div className="mx-auto max-w-[720px]">
      <div className="mt-2 flex items-start gap-2">
        <h1 className="min-w-0 flex-1 text-2xl font-bold md:text-display">
          <input
            value={title}
            onChange={(e) => changeTitle(e.target.value)}
            maxLength={200}
            aria-label="Note title"
            aria-invalid={!title.trim()}
            className="min-h-11 w-full rounded-sm bg-transparent outline-none focus-visible:outline-2 focus-visible:outline-ring"
          />
        </h1>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Actions for this Note" title="Actions">
              <EllipsisVertical size={20} strokeWidth={1.75} aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>Delete Note</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!title.trim() && <p className="text-sm font-medium text-destructive">Enter a title. The last saved title is kept until you do.</p>}
      <p aria-live="polite" className="min-h-5 text-sm text-muted-foreground">{STATUS[status.kind](status)}</p>

      {other && (
        <div role="alert" className="mt-3 rounded-md bg-warning-subtle p-4 text-warning">
          <p className="font-medium">This Note was changed on another device.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={keepMine}>Keep mine</Button>
            <Button variant="outline" onClick={() => setDialog("load")}>Load the other version</Button>
          </div>
        </div>
      )}

      <div role="toolbar" aria-label="Formatting" className="sticky top-0 z-10 mt-3 flex flex-wrap gap-1 border-b border-border bg-background py-1">
        {tool("Heading", Heading2, !!active?.heading, () => editor?.chain().focus().toggleHeading({ level: 2 }).run())}
        {tool("Bold", Bold, !!active?.bold, () => editor?.chain().focus().toggleBold().run())}
        {tool("List", List, !!active?.list, () => editor?.chain().focus().toggleBulletList().run())}
        {tool("Link", Link2, !!active?.link, () => setDialog("link"))}
        {tool("Code block", Code, !!active?.code, () => editor?.chain().focus().toggleCodeBlock().run())}
      </div>
      <div className="mt-3">{editor ? <EditorContent editor={editor} /> : <div className="min-h-64 rounded-md border border-input bg-card" />}</div>
      <AttachmentList noteId={note.id} initial={note.attachments} />

      <LinkDialog
        key={dialog === "link" ? "open" : "closed"} // a fresh field each time it opens
        open={dialog === "link"}
        initial={(editor?.getAttributes("link").href as string | undefined) ?? ""}
        onClose={() => setDialog(null)}
        onSave={(href) => {
          const chain = editor?.chain().focus().extendMarkRange("link");
          if (href) chain?.setLink({ href }).run();
          else chain?.unsetLink().run();
          setDialog(null);
        }}
      />

      <AlertDialog open={dialog === "load"} onOpenChange={(o) => !o && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace your text with the other version?</AlertDialogTitle>
            <AlertDialogDescription>Your unsaved text will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={loadOther}>Replace</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={dialog === "delete"} onOpenChange={(o) => !o && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &quot;{title.trim() || note.title}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              {note.attachments.length ? `The Note and its ${note.attachments.length === 1 ? "Attachment are" : `${note.attachments.length} Attachments are`} deleted.` : "The Note is deleted."} It can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={remove}>Delete Note</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function LinkDialog({ open, initial, onClose, onSave }: { open: boolean; initial: string; onClose: () => void; onSave: (href: string) => void }) {
  const [href, setHref] = useState(initial);
  const [error, setError] = useState("");
  return (
    <ResponsiveDialog open={open} onOpenChange={(o) => !o && onClose()} title="Link" description="Leave the address empty to remove the link.">
      <form
        noValidate
        className="grid gap-4 pb-4"
        onSubmit={(e) => {
          e.preventDefault();
          const v = href.trim();
          if (v && !LINK_PROTOCOLS.test(v)) return setError("Start the address with https://, http:// or mailto:");
          onSave(v);
        }}
      >
        <Field data-invalid={!!error}>
          <FieldLabel htmlFor="link-href">Address</FieldLabel>
          <Input id="link-href" type="url" inputMode="url" value={href} onChange={(e) => setHref(e.target.value)} placeholder="https://" aria-invalid={!!error} aria-describedby={error ? "link-href-error" : undefined} />
          {error && <FieldError id="link-href-error">{error}</FieldError>}
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit">Save link</Button>
        </div>
      </form>
    </ResponsiveDialog>
  );
}
