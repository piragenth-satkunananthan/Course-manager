"use client";
// The steps of an Assignment (#264), in its detail window: add, tick, change, move and delete. Read when the window opens.
import { ArrowDown, ArrowUp, LoaderCircle, Pencil, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import * as z from "zod";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type ApiError, apiFetch, toastApiError } from "@/lib/api-fetch";
import { formatDate } from "@/lib/format";
import { MAX_STEPS, Step, StepSuggestion } from "@/shared/schemas/assignment-step";

const Steps = z.array(Step);
const Suggestions = z.array(StepSuggestion);

/** The text and date of a new or an existing step. Shows what the server says is wrong next to its field. */
function StepForm({ id, step, dueDate, save, onCancel, children }: { id: string; step?: Step; dueDate: string; save: (v: { text: string; date: string }) => Promise<ApiError | null>; onCancel: () => void; children?: React.ReactNode }) {
  const [text, setText] = useState(step?.text ?? "");
  const [date, setDate] = useState(step?.date ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return setErrors({ text: "Enter the step" });
    setPending(true);
    const error = await save({ text, date });
    setPending(false);
    if (!error) return;
    if (error.fieldErrors) setErrors(error.fieldErrors);
    else toastApiError(error);
  }

  const field = (name: "text" | "date", label: string, input: React.ReactNode) => (
    <div>
      <Label htmlFor={`${id}-${name}`}>{label}</Label>
      {input}
      {errors[name] && <p id={`${id}-${name}-error`} role="alert" className="mt-1 text-sm text-destructive">{errors[name]}</p>}
    </div>
  );
  const wrong = (name: string) => ({ "aria-invalid": !!errors[name], "aria-describedby": errors[name] ? `${id}-${name}-error` : undefined });
  return (
    <form onSubmit={submit} noValidate className="space-y-3 rounded-md border border-border p-3">
      {field("text", "Step", <Input id={`${id}-text`} autoFocus value={text} maxLength={200} onChange={(e) => setText(e.target.value)} {...wrong("text")} />)}
      {field("date", "Do it by (optional)", <Input id={`${id}-date`} type="date" value={date} max={dueDate} onChange={(e) => setDate(e.target.value)} {...wrong("date")} />)}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {children}
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={pending}>{step ? "Save step" : "Add"}</Button>
      </div>
    </form>
  );
}

/** What the AI suggests, to change before it is added (#266). Nothing is saved until Apply. */
function SuggestedSteps({ id, suggested, dueDate, apply, onCancel }: { id: string; suggested: StepSuggestion[]; dueDate: string; apply: (steps: { text: string; date: string }[]) => Promise<ApiError | null>; onCancel: () => void }) {
  const [rows, setRows] = useState(() => suggested.map((s, i) => ({ key: i, text: s.text, date: s.date ?? "" })));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const set = (key: number, v: { text?: string; date?: string }) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...v } : r)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const steps = rows.filter((r) => r.text.trim()).map(({ text, date }) => ({ text, date }));
    if (!steps.length) return setError("Keep at least one step, or cancel");
    setPending(true);
    const refused = await apply(steps);
    setPending(false);
    if (refused) setError(Object.values(refused.fieldErrors ?? {})[0] ?? refused.message);
  }
  return (
    <form onSubmit={submit} noValidate aria-labelledby={`${id}-title`} className="space-y-3 rounded-md border border-border p-3">
      <p id={`${id}-title`} className="text-sm font-medium">Suggested by AI. Change what you like, then press Apply.</p>
      <ul className="space-y-3">
        {rows.map((r, i) => (
          <li key={r.key} className="flex items-start gap-2">
            <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[1fr_10rem]">
              <Input aria-label={`Step ${i + 1}`} value={r.text} maxLength={200} onChange={(e) => set(r.key, { text: e.target.value })} />
              <Input aria-label={`Do step ${i + 1} by`} type="date" value={r.date} max={dueDate} onChange={(e) => set(r.key, { date: e.target.value })} />
            </div>
            <Button type="button" variant="ghost" size="icon" aria-label={`Leave out step ${i + 1}`} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}><X aria-hidden="true" /></Button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={pending}>Apply</Button>
      </div>
    </form>
  );
}

export function AssignmentSteps({ assignmentId, dueDate, today, submitted }: { assignmentId: string; dueDate: string; today: string; submitted: boolean }) {
  const [steps, setSteps] = useState<Step[] | "failed" | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // a step's id, or "new"
  const [pending, setPending] = useState(false);
  const [suggested, setSuggested] = useState<StepSuggestion[] | null>(null);
  const [thinking, setThinking] = useState(false);
  const path = `/assignments/${assignmentId}/steps`;

  const load = useCallback(async () => {
    const res = await apiFetch(path, { schema: Steps });
    setSteps(res.ok ? res.data : "failed");
  }, [path]);
  useEffect(() => {
    let here = true;
    void apiFetch(path, { schema: Steps }).then((res) => here && setSteps(res.ok ? res.data : "failed"));
    return () => void (here = false);
  }, [path, dueDate]); // a moved due date moves them too

  if (steps === "failed") return <p className="text-sm text-muted-foreground">Couldn&apos;t load the steps. Open this again to retry.</p>;
  if (!steps) return null;

  const put = (next: Step) => setSteps(steps.map((s) => (s.id === next.id ? next : s)));
  /** After a refusal the list shows what is true now. */
  const failed = (error: ApiError) => (toastApiError(error), void load());

  async function change(s: Step, body: object) {
    const res = await apiFetch(`/assignment-steps/${s.id}`, { method: "PATCH", body: { ...body, expectedVersion: s.version }, schema: Step });
    if (res.ok) put(res.data);
    return res.ok ? null : res.error;
  }
  async function tick(s: Step, done: boolean) {
    setPending(true);
    const error = await change(s, { done });
    setPending(false);
    if (error) failed(error);
  }
  async function saveEdit(s: Step, v: { text: string; date: string }) {
    const error = await change(s, v);
    if (error && !error.fieldErrors) void load();
    if (!error || error.code === "CONFLICT") setEditing(null);
    return error;
  }
  async function add(v: { text: string; date: string }) {
    const res = await apiFetch(path, { method: "POST", body: v, schema: Steps });
    if (!res.ok) return res.error;
    setSteps(res.data);
    setEditing(null);
    return null;
  }
  async function suggest() {
    setThinking(true);
    const res = await apiFetch(`${path}/suggest`, { method: "POST", schema: Suggestions });
    setThinking(false);
    if (res.ok) setSuggested(res.data);
    else toastApiError(res.error);
  }
  async function apply(steps: { text: string; date: string }[]) {
    const res = await apiFetch(`${path}/bulk`, { method: "POST", body: { steps }, schema: Steps });
    if (!res.ok) return res.error;
    setSteps(res.data);
    setSuggested(null);
    return null;
  }
  async function remove(s: Step) {
    setPending(true);
    const res = await apiFetch(`/assignment-steps/${s.id}?expectedVersion=${s.version}`, { method: "DELETE" });
    setPending(false);
    setEditing(null);
    if (!res.ok) return failed(res.error);
    setSteps((all) => (Array.isArray(all) ? all.filter((x) => x.id !== s.id) : all));
  }
  async function move(i: number, by: 1 | -1) {
    const ids = (steps as Step[]).map((s) => s.id);
    [ids[i], ids[i + by]] = [ids[i + by]!, ids[i]!];
    setPending(true);
    const res = await apiFetch(`${path}/order`, { method: "PUT", body: { ids }, schema: Steps });
    setPending(false);
    if (res.ok) setSteps(res.data);
    else failed(res.error);
  }

  const done = steps.filter((s) => s.doneAt).length;
  return (
    <section aria-labelledby={`steps-${assignmentId}`}>
      <h3 id={`steps-${assignmentId}`} className="text-sm font-medium">
        Steps{steps.length > 0 && <span className="font-normal text-muted-foreground"> · {done} of {steps.length} done</span>}
      </h3>
      {steps.length > 0 && (
        <ul className="mt-1 space-y-1">
          {steps.map((s, i) => (
            <li key={s.id}>
              {editing === s.id ? (
                <StepForm id={`step-${s.id}`} step={s} dueDate={dueDate} save={(v) => saveEdit(s, v)} onCancel={() => setEditing(null)}>
                  <Button type="button" variant="outline" size="icon" aria-label="Move up" disabled={pending || i === 0} onClick={() => move(i, -1)}><ArrowUp aria-hidden="true" /></Button>
                  <Button type="button" variant="outline" size="icon" aria-label="Move down" disabled={pending || i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown aria-hidden="true" /></Button>
                  <Button type="button" variant="outline" disabled={pending} onClick={() => remove(s)}>Delete step</Button>
                </StepForm>
              ) : (
                <div className="flex min-h-11 items-center gap-3">
                  <Checkbox id={`done-${s.id}`} checked={!!s.doneAt} disabled={pending} onCheckedChange={(v) => tick(s, v === true)} />
                  <label htmlFor={`done-${s.id}`} className="min-w-0 flex-1 py-1">
                    <span className={`block break-words ${s.doneAt ? "text-muted-foreground line-through" : ""}`}>{s.text}</span>
                    {s.date && (
                      <span className={`block text-sm tabular-nums ${!s.doneAt && s.date < today ? "text-destructive" : "text-muted-foreground"}`}>
                        {s.date === today ? "Today" : formatDate(s.date)}{!s.doneAt && s.date < today && " · late"}
                      </span>
                    )}
                  </label>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Edit step: ${s.text}`} onClick={() => setEditing(s.id)}><Pencil aria-hidden="true" /></Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2">
        {suggested ? (
          <SuggestedSteps id={`suggested-${assignmentId}`} suggested={suggested} dueDate={dueDate} apply={apply} onCancel={() => setSuggested(null)} />
        ) : editing === "new" ? (
          <StepForm id={`step-new-${assignmentId}`} dueDate={dueDate} save={add} onCancel={() => setEditing(null)} />
        ) : (
          steps.length < MAX_STEPS && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => setEditing("new")}>Add step</Button>
              {!submitted && (
                <Button type="button" variant="outline" disabled={thinking} onClick={suggest}>
                  {thinking ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
                  {thinking ? "Thinking of steps…" : "Suggest steps"}
                </Button>
              )}
            </div>
          )
        )}
      </div>
    </section>
  );
}
