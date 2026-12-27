"use client";
// Settings → Online classes (#126, spec #124): connect Google Drive (where recordings go) and, per Course, "Record online
// classes", off until the Student confirms the lecturer and class agreed (D6).
import { CircleCheck, TriangleAlert } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { DRIVE_RESULTS, type DriveView } from "@/shared/schemas/google-drive";
import { type RecordingSettings, Settings } from "@/shared/schemas/settings";
import { Choice } from "./defaults-section";
import { Unsaved } from "./unsaved";

type CourseSwitch = { id: string; label: string; recordOnline: boolean };

const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Colombo", day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));

export function OnlineClassesSection({ drive, courses, recording }: { drive: DriveView; courses: CourseSwitch[]; recording: RecordingSettings }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [dialog, setDialog] = useState<{ kind: "disconnect" } | { kind: "consent"; course: CourseSwitch } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [picture, setPicture] = useState(recording);
  const [name, setName] = useState(recording.name);
  const [nameError, setNameError] = useState<string | null>(null);

  // Back from Google: say how it went once, then drop ?drive= from the address.
  const result = params.get("drive") as keyof typeof DRIVE_RESULTS | null;
  useEffect(() => {
    if (!result || !(result in DRIVE_RESULTS)) return;
    (result === "connected" ? toast.success : toast.error)(DRIVE_RESULTS[result]);
    router.replace(`${pathname}#online-classes`, { scroll: false });
  }, [result, pathname, router]);

  async function disconnect() {
    setPending("drive");
    const res = await apiFetch("/google-drive", { method: "DELETE" });
    setPending(null);
    setDialog(null);
    if (!res.ok) return toastApiError(res.error);
    toast.success("Google Drive disconnected");
    router.refresh();
  }
  async function setRecord(c: CourseSwitch, on: boolean) {
    setPending(c.id);
    const res = await apiFetch(`/courses/${c.id}`, { method: "PATCH", body: { recordOnline: on } });
    setPending(null);
    setDialog(null);
    if (!res.ok) return toastApiError(res.error);
    router.refresh();
  }

  async function savePicture(change: Partial<RecordingSettings>) {
    setPending("picture");
    const res = await apiFetch("/settings", { method: "PATCH", body: { recording: change }, schema: Settings });
    setPending(null);
    if (!res.ok) return toastApiError(res.error);
    setPicture(res.data.recording);
    toast.success("Recording settings saved");
    router.refresh();
  }

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    setPending("picture");
    setNameError(null);
    const res = await apiFetch("/settings", { method: "PATCH", body: { recording: { name } }, schema: Settings });
    setPending(null);
    if (!res.ok) return setNameError(res.error.fieldErrors?.recording ?? res.error.message);
    setPicture(res.data.recording);
    setName(res.data.recording.name);
    toast.success("Name in Zoom saved");
    router.refresh();
  }

  const connected = !!drive.email && !drive.disconnectedAt;
  const connectButton = (label: string) =>
    drive.available ? (
      <Button asChild variant="outline" className="mt-4">
        <a href="/api/v1/google-drive/connect">{label}</a>
      </Button>
    ) : (
      <p className="mt-4 text-sm text-muted-foreground">Google Drive isn&apos;t set up on this server yet.</p>
    );

  return (
    <section id="online-classes" aria-labelledby="online-classes-heading" className="scroll-mt-4 rounded-md border border-border bg-card p-4 md:p-6">
      <h2 id="online-classes-heading" className="text-title font-semibold">Online classes</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Recordings of online classes are saved to your Google Drive, in a Course-manager folder with one folder per Course. Course-manager can see only the files it adds.
      </p>

      <h3 className="mt-4 font-semibold">Google Drive</h3>
      {drive.disconnectedAt ? (
        <>
          <p className="mt-2 flex gap-2 rounded-sm bg-warning-subtle p-3 text-sm text-warning">
            <TriangleAlert size={20} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
            Google Drive disconnected on {day(drive.disconnectedAt)}: Google no longer accepts the connection to {drive.email}. Online classes can&apos;t be saved until you connect again.
          </p>
          {connectButton("Connect again")}
        </>
      ) : connected ? (
        <>
          <p className="mt-2 flex items-center gap-2 text-sm">
            <CircleCheck size={20} strokeWidth={1.75} aria-hidden="true" className="text-success" />
            Connected to {drive.email} · since {day(drive.connectedAt!)}
          </p>
          {drive.almostFull && (
            <p className="mt-2 flex gap-2 rounded-sm bg-warning-subtle p-3 text-sm text-warning">
              <TriangleAlert size={20} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
              Google Drive is almost full: less than 1 GB is free, so the next recording may not fit. Delete files you don&apos;t need and empty the bin. This goes away within an hour of there being space.
            </p>
          )}
          <Button variant="outline" className="mt-4" onClick={() => setDialog({ kind: "disconnect" })}>Disconnect</Button>
        </>
      ) : (
        connectButton("Connect Google Drive")
      )}

      <h3 className="mt-6 font-semibold">Record online classes</h3>
      {courses.length ? (
        <ul className="mt-2 divide-y divide-border">
          {courses.map((c) => (
            <li key={c.id} className="flex min-h-11 items-center justify-between gap-4 py-2">
              <label htmlFor={`record-${c.id}`} className="text-sm">{c.label}</label>
              <Switch
                id={`record-${c.id}`}
                checked={c.recordOnline}
                disabled={pending === c.id}
                onCheckedChange={(on) => (on ? setDialog({ kind: "consent", course: c }) : setRecord(c, false))}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Add Courses to the current Semester to choose which are recorded.</p>
      )}
      <p className="mt-2 text-sm text-muted-foreground">Off for every Course until you turn it on.{!connected && " Connect Google Drive first, or recordings will have nowhere to go."}</p>

      <h3 className="mt-6 font-semibold">Recording settings</h3>
      <div className="mt-2 grid gap-4 md:grid-cols-2">
        <Choice
          label="Smoothness"
          value={String(picture.fps)}
          onChange={(v) => savePicture({ fps: Number(v) })}
          disabled={pending === "picture"}
          options={[{ value: "15", label: "Standard (15 frames a second)" }, { value: "25", label: "Smooth (25 frames a second)" }]}
        />
        <Choice
          label="Picture quality"
          value={picture.quality}
          onChange={(v) => savePicture({ quality: v as RecordingSettings["quality"] })}
          disabled={pending === "picture"}
          options={[{ value: "small", label: "Small file" }, { value: "standard", label: "Standard" }, { value: "high", label: "High" }]}
        />
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        For every Course, from the next recording on. Standard suits slides and writing. Smooth and High make bigger files, so they fill your Google Drive sooner. Zoom may still send fewer frames.
      </p>
      <form onSubmit={saveName} noValidate className="mt-4 space-y-2">
        <label htmlFor="recorder-name" className="block text-sm font-medium">Name in Zoom</label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="recorder-name"
            autoComplete="off"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameError(null);
            }}
            aria-invalid={!!nameError}
            aria-describedby={nameError ? "recorder-name-error recorder-name-help" : "recorder-name-help"}
            className="md:max-w-xs"
          />
          <Button type="submit" variant="outline" disabled={pending === "picture" || name.trim() === picture.name} className="max-md:w-full">Save name</Button>
          <Unsaved when={name.trim() !== picture.name} what="Recording settings" />
        </div>
        {nameError && <p id="recorder-name-error" role="alert" className="text-sm text-destructive">{nameError}</p>}
        <p id="recorder-name-help" className="text-sm text-muted-foreground">
          The recorder joins each class as <span className="break-words">&ldquo;{picture.name}&rdquo;</span>. A new name is for classes that start more than 15 minutes from now. Zoom doesn&apos;t show the class that it&apos;s recording, so tell them yourself.
        </p>
      </form>

      <AlertDialog open={dialog?.kind === "disconnect"} onOpenChange={(o) => !o && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Google Drive?</AlertDialogTitle>
            <AlertDialogDescription>Online classes won&apos;t be recorded until you connect again. Recordings already in your Drive stay there.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={disconnect} disabled={pending === "drive"}>Disconnect</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={dialog?.kind === "consent"} onOpenChange={(o) => !o && setDialog(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Record {dialog?.kind === "consent" ? dialog.course.label : ""} online classes?</AlertDialogTitle>
            <AlertDialogDescription>
              A recorder joins each online class as &ldquo;{picture.name}&rdquo; and records what&apos;s shown and said. Zoom doesn&apos;t show the class that it&apos;s recording, so tell them yourself. Only turn this on if the lecturer and the class agreed to it being recorded.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button onClick={() => dialog?.kind === "consent" && setRecord(dialog.course, true)} disabled={!!pending}>They agreed: record</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
