"use client";
// One change made through the Assistant (M5, #145), as the server did it, with Undo or why not. In the chat and the Activity Log.
import { CircleCheck, MessageCircleQuestion, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { formatDate } from "@/lib/format";
import { instantToLocal } from "@/server/domain/time";
import { AssistantAction } from "@/shared/schemas/assistant";

/** `inLog`: the Activity Log's copy says who made it and when. `onUndone` keeps the chat's copy right without a reload. */
export function ChatChange({ item, inLog = false, onUndone, onLeave }: { item: AssistantAction; inLog?: boolean; onUndone?: (a: AssistantAction) => void; onLeave?: () => void }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function undo() {
    setPending(true);
    const res = await apiFetch(`/assistant/actions/${item.id}/undo`, { method: "POST", schema: AssistantAction });
    setPending(false);
    if (!res.ok) {
      if (res.error.code === "UNDO_BLOCKED") onUndone?.({ ...item, canUndo: false, undoBlockedReason: res.error.message });
      else toastApiError(res.error);
      return router.refresh();
    }
    onUndone?.(res.data);
    if (inLog) toast.success(`Undone: ${item.summary}`); // in the chat it would cover the box, and the card says so
    router.refresh();
  }
  const at = instantToLocal(new Date(item.createdAt));
  const Icon = inLog ? MessageCircleQuestion : CircleCheck;
  const reasonId = `chat-undo-reason-${item.id}`;
  return (
    <li className="rounded-md border border-border bg-card p-3 wrap-anywhere">
      <p className="flex items-start gap-2 font-semibold">
        <Icon size={20} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 shrink-0 text-primary" />
        <span className={`whitespace-pre-line ${item.undoneAt ? "text-muted-foreground line-through" : ""}`}>{item.summary}</span>
      </p>
      {inLog && <p className="mt-1 text-sm text-muted-foreground">You, in chat · {formatDate(at.date)}, {at.time}</p>}
      {item.result !== null ? (
        <p className="mt-1 text-sm text-muted-foreground" role="status">{item.result}{!item.waiting && !inLog && <> <Link href="/activity" onClick={onLeave} className="font-medium text-primary underline">See the Activity Log</Link></>}</p>
      ) : item.undoneAt ? (
        <Badge variant="secondary" className="mt-1 text-muted-foreground"><CircleCheck aria-hidden="true" />Undone</Badge>
      ) : (
        <div className="mt-2 flex flex-col items-end gap-1">
          <Button variant="outline" onClick={undo} disabled={!item.canUndo || pending} aria-label={`Undo: ${item.summary}`} aria-describedby={item.canUndo ? undefined : reasonId}>
            <Undo2 size={20} strokeWidth={1.75} aria-hidden="true" />
            Undo
          </Button>
          {!item.canUndo && <p id={reasonId} className="text-sm text-muted-foreground">{item.undoBlockedReason}</p>}
        </div>
      )}
    </li>
  );
}
