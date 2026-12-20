// The recorder VM's start/stop decision (#127, spec #124 D1, D8). Pure: the worker passes the classes and the VM's power state.
export type RecorderClass = { startsAt: Date; endsAt: Date | null; status: string };

const MIN = 60_000;
export const START_BEFORE_MIN = 10;
export const HAND_OUT_MIN = 15; // the recorder is given a class's link up to 15 minutes either side of its start
const KEEP_ON_MIN = 60; // and, with no class being recorded, deallocated only when none starts in the next hour
// shortcut: an hour for the upload is a guess, until #125 measures a real recording's size.
const UPLOAD_MIN = 60;
const BUSY = new Set(["starting", "waiting_room", "recording", "uploading"]);

/** D8: the recorder leaves at the class's end + 30 minutes, or 3 hours after the start when no end is known. */
const leaveBy = (c: RecorderClass) => (c.endsAt ? +c.endsAt + 30 * MIN : +c.startsAt + 180 * MIN);

/** The recorder has this class: given out, and not past its leave time plus the upload (so a stuck row lets go). */
export const recorderHas = (c: RecorderClass, now: Date) => BUSY.has(c.status) && +now < leaveBy(c) + UPLOAD_MIN * MIN;

/**
 * What to do with the VM now: start it, deallocate it, or leave it as it is (null). Deallocated only after the day's last
 * class (ADR-0008): none starting, in the waiting room, recording or uploading, and none starting in the next hour.
 */
export function recorderAction(now: Date, classes: RecorderClass[], powerState: string): "start" | "deallocate" | null {
  const t = +now;
  const busy = classes.some((c) => recorderHas(c, now));
  const waiting = classes.filter((c) => c.status === "scheduled");
  const due = waiting.some((c) => +c.startsAt - START_BEFORE_MIN * MIN <= t && t <= +c.startsAt + HAND_OUT_MIN * MIN);
  const soon = waiting.some((c) => +c.startsAt > t && +c.startsAt - t <= KEEP_ON_MIN * MIN);
  if (busy || due) return powerState === "PowerState/running" || powerState === "PowerState/starting" ? null : "start";
  if (soon) return null;
  return powerState === "PowerState/deallocated" || powerState === "PowerState/deallocating" ? null : "deallocate";
}
