"use client";
// The Assistant (M5, #144): the Ask button on every page, and its chat: a side panel on desktop, the whole screen on a phone.
// What it changed (#145) shows as cards with Undo, and what must be confirmed as one with Apply and Cancel.
import { LoaderCircle, MessageCircleQuestion, SendHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import * as z from "zod";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { ChatChange } from "@/components/app/chat-change";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { ASSISTANT_MAX_CHARS, AssistantDecided, AssistantEvent, AssistantMessage, type AssistantProposal } from "@/shared/schemas/assistant";
import { ErrorBody } from "@/shared/schemas/common";

const EXAMPLES = ["What's due this week?", "How many more classes can I miss?", "Mark today's classes as present"];
const NO_ANSWER = "Couldn't reach the server. Check your connection and try again.";

/** Sends a message and reads the server's events as they come. Resolves to the saved messages, or why there are none. */
async function ask(text: string, onDoing: (text: string) => void): Promise<{ messages: AssistantMessage[] } | { error: string }> {
  try {
    const res = await fetch("/api/v1/assistant/messages", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    if (!res.ok || !res.body) return { error: ErrorBody.safeParse(await res.json()).data?.error.message ?? NO_ANSWER };
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    for (let rest = ""; ; ) {
      const { done, value } = await reader.read();
      if (done) return { error: NO_ANSWER };
      const events = (rest + value).split("\n\n");
      rest = events.pop()!;
      for (const raw of events) {
        const e = AssistantEvent.parse(JSON.parse(raw.slice("data: ".length)));
        if (e.type === "doing") onDoing(e.text);
        else return e.type === "done" ? { messages: e.messages } : { error: e.message };
      }
    }
  } catch {
    return { error: NO_ANSWER };
  }
}

/** Changes waiting for the Student: exactly what will happen, then Apply or Cancel. */
function Proposal({ item, onDecided }: { item: AssistantProposal; onDecided: (m: AssistantMessage | null) => void }) {
  const [pending, setPending] = useState(false);
  async function decide(what: "apply" | "cancel") {
    setPending(true);
    const res = await apiFetch(`/assistant/proposals/${item.id}/${what}`, { method: "POST", schema: AssistantDecided });
    setPending(false);
    if (!res.ok) {
      toast.error(res.error.message);
      return onDecided(null);
    }
    if (res.data.problem) toast.error(res.data.problem);
    onDecided(res.data.message);
  }
  if (item.status === "applied") return null; // its changes are listed instead
  const open = item.status === "open";
  return (
    <section aria-label={open ? "Waiting for you" : "Not applied"} className="mt-2 rounded-md border border-warning bg-warning-subtle p-3">
      <p className="font-semibold">{open ? "Nothing has changed yet. Apply this?" : item.status === "cancelled" ? "Cancelled: nothing was changed" : "Not applied: ask again"}</p>
      <ul className={`mt-1 list-disc pl-5 whitespace-pre-line wrap-anywhere ${open ? "" : "text-muted-foreground"}`}>{item.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
      {open && (
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={pending} onClick={() => decide("cancel")}>Cancel</Button>
          <Button disabled={pending} onClick={() => decide("apply")}>Apply</Button>
        </div>
      )}
    </section>
  );
}

export function AssistantPanel() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<AssistantMessage[] | null>(null); // null: not loaded yet
  const [text, setText] = useState("");
  const [asking, setAsking] = useState<{ text: string; doing: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) end.current?.scrollIntoView({ block: "end" });
  }, [open, messages, asking, error]);

  // Reading a message again (#147) ends in the worker, a minute or two later: look until its result is there.
  const waiting = open && !!messages?.some((m) => m.actions.some((a) => a.waiting));
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(async () => {
      const res = await apiFetch("/assistant/messages", { schema: z.array(AssistantMessage) });
      if (!res.ok || res.data.some((m) => m.actions.some((a) => a.waiting))) return;
      setMessages(res.data);
      router.refresh();
    }, 10_000);
    return () => clearInterval(timer);
  }, [waiting, router]);

  async function openChange(next: boolean) {
    setOpen(next);
    if (!next || messages || asking) return;
    const res = await apiFetch("/assistant/messages", { schema: z.array(AssistantMessage) });
    if (res.ok) setMessages(res.data);
    else setError(res.error.message);
  }

  async function send(question: string) {
    const q = question.trim();
    if (!q || asking) return;
    setError(null);
    setText("");
    setAsking({ text: q, doing: "Thinking…" });
    const r = await ask(q, (doing) => setAsking({ text: q, doing }));
    setAsking(null);
    if ("error" in r) {
      setError(r.error);
      setText((typed) => typed || q); // to send again, unless something new was typed
    } else {
      setMessages((m) => [...(m ?? []), ...r.messages]);
      if (r.messages.some((m) => m.actions.length)) router.refresh(); // the page behind shows the change
    }
  }

  const replace = (next: AssistantMessage) => setMessages((all) => all?.map((m) => (m.id === next.id ? next : m)) ?? null);
  /** After Apply or Cancel; null: it was refused, so read how everything stands now. */
  async function decided(next: AssistantMessage | null) {
    box.current?.focus(); // the buttons go away
    if (next) replace(next);
    else {
      const res = await apiFetch("/assistant/messages", { schema: z.array(AssistantMessage) });
      if (res.ok) setMessages(res.data);
    }
    router.refresh();
  }

  async function clear() {
    setConfirming(false);
    const res = await apiFetch("/assistant/messages", { method: "DELETE" });
    if (!res.ok) return toastApiError(res.error);
    setMessages([]);
    setError(null);
    toast.success("Chat cleared");
  }

  const empty = messages?.length === 0 && !asking;
  return (
    <Sheet open={open} onOpenChange={openChange}>
      <SheetTrigger asChild>
        <Button className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20 rounded-full shadow-md md:right-8 md:bottom-8">
          <MessageCircleQuestion size={20} strokeWidth={1.75} aria-hidden="true" />
          Ask
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <SheetHeader className="border-b border-border pr-14">
          <SheetTitle>Ask</SheetTitle>
          <SheetDescription>Ask about your timetable, Deadlines, Attendance and Notes, or say what to change.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {messages === null && !asking && !error && <p className="text-muted-foreground">Loading…</p>}
          {empty && (
            <div className="space-y-2">
              <p className="text-muted-foreground">Try one of these:</p>
              {EXAMPLES.map((q) => (
                <Button key={q} variant="outline" className="w-full justify-start" onClick={() => send(q)}>{q}</Button>
              ))}
            </div>
          )}
          <ul role="log" aria-label="Chat" className="space-y-3">
            {messages?.map((m) => (
              <li key={m.id} className={m.role === "student" ? "ml-8 rounded-md bg-primary-subtle p-3" : "mr-8 rounded-md border border-border bg-card p-3"}>
                <span className="sr-only">{m.role === "student" ? "You: " : "Answer: "}</span>
                <span className="wrap-anywhere whitespace-pre-line">{m.text}</span>
                {m.actions.length > 0 && (
                  <ul aria-label="Changes" className="mt-2 space-y-2">
                    {m.actions.map((a) => (
                      <ChatChange key={a.id} item={a} onLeave={() => setOpen(false)} onUndone={(next) => replace({ ...m, actions: m.actions.map((x) => (x.id === next.id ? next : x)) })} />
                    ))}
                  </ul>
                )}
                {m.proposal && <Proposal item={m.proposal} onDecided={decided} />}
                {m.choices.length > 0 && m.id === messages.at(-1)?.id && !asking && (
                  <ul aria-label="Which one?" className="mt-2 space-y-2">
                    {m.choices.map((c) => (
                      <li key={c}><Button variant="outline" className="h-auto min-h-11 w-full justify-start py-2 text-left whitespace-normal md:min-h-10" onClick={() => send(c)}>{c}</Button></li>
                    ))}
                  </ul>
                )}
                {m.links.length > 0 && (
                  <ul aria-label="Links" className="mt-2 flex flex-wrap gap-2">
                    {m.links.map((l) => (
                      <li key={l.href} className="max-w-full">
                        <Button variant="outline" asChild className="max-w-full">
                          {fileOf(l.href) ? (
                            <a href={fileOf(l.href)!} target="_blank" rel="noopener"><span className="truncate">{l.label}</span></a>
                          ) : (
                            <Link href={l.href} onClick={() => setOpen(false)}><span className="truncate">{l.label}</span></Link>
                          )}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
            {asking && (
              <li className="ml-8 rounded-md bg-primary-subtle p-3"><span className="sr-only">You: </span><span className="wrap-anywhere whitespace-pre-line">{asking.text}</span></li>
            )}
          </ul>
          <p role="status" className={asking ? "mt-3 flex items-center gap-2 text-muted-foreground" : "sr-only"}>
            {asking && <><LoaderCircle size={20} className="animate-spin" aria-hidden="true" />{asking.doing}</>}
          </p>
          {error && <p role="alert" className="mt-3 text-destructive">{error}</p>}
          <div ref={end} />
        </div>
        <form className="border-t border-border p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]" onSubmit={(e) => (e.preventDefault(), void send(text))}>
          <div className="flex items-end gap-2">
            <Textarea
              ref={box}
              aria-label="Your message" aria-describedby="ask-notice" placeholder="Ask, or say what to change" rows={2} maxLength={ASSISTANT_MAX_CHARS} value={text} className="max-h-40 flex-1"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                void send(text);
              }}
            />
            <Button type="submit" size="icon" aria-label="Send" disabled={!!asking || !text.trim()}><SendHorizontal size={20} strokeWidth={1.75} aria-hidden="true" /></Button>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <p id="ask-notice" className="text-sm text-muted-foreground">Sent to NVIDIA&apos;s AI. Check important dates.</p>
            {!!messages?.length && <Button type="button" variant="ghost" disabled={!!asking} onClick={() => setConfirming(true)}>Clear chat</Button>}
          </div>
        </form>
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          {/* Clear chat goes away with the messages, so focus can't return to it. */}
          <AlertDialogContent onCloseAutoFocus={(e) => (e.preventDefault(), box.current?.focus())}>
            <AlertDialogHeader>
              <AlertDialogTitle>Clear this chat?</AlertDialogTitle>
              <AlertDialogDescription>Every question and answer is erased. Changes it made stay, but can no longer be undone from the chat or the Activity Log.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button variant="destructive" onClick={clear}>Clear chat</Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  );
}

/** A lecture file's page (#261): the link names the file's Note, which the Android app opens, and the file itself, opened here at that page. */
const fileOf = (href: string) => {
  const m = /\?file=([0-9a-f-]{36})(#page=\d+)$/.exec(href);
  return m && `/api/v1/attachments/${m[1]}/file${m[2]}`;
};
