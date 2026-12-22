// The recorder VM's start/stop decision (#127, spec #124 D1, D8), and what to do when a class or the VM goes wrong (#129).
// Pure: the worker passes the classes and the VM's power state ("unknown" when Azure doesn't say).
export type RecorderClass = {
  startsAt: Date; endsAt: Date | null; status: string;
  reportedAt?: Date; restartAt?: Date | null; restartedAt?: Date | null; // of a class the recorder has or had (#129)
};

const MIN = 60_000;
export const START_BEFORE_MIN = 10;
export const HAND_OUT_MIN = 15; // the recorder is given a class's link up to 15 minutes either side of its start
const KEEP_ON_MIN = 60; // and, with no class being recorded, deallocated only when none starts in the next hour
// #129: the recorder tries an upload again after 1 minute, 10 minutes and an hour; the rest is for joining the parts and
// four slow uploads. A class still reporting after that is ended, so a stuck recorder can't keep the VM on.
const UPLOAD_MIN = 240;
const SILENT_MIN = 5; // no report for this long: the recorder VM is restarted, once for a class
const GIVE_UP_MIN = 15; // still none this long after the restart began: the class has failed
const BUSY = new Set(["starting", "waiting_room", "recording", "uploading"]);

const RUNNING = "PowerState/running";
const DEALLOCATED = "PowerState/deallocated";
const DEALLOCATING = "PowerState/deallocating";
const GONE_OFF = new Set([DEALLOCATED, DEALLOCATING, "PowerState/stopped", "PowerState/stopping"]);

/** D8: the recorder leaves at the class's end + 30 minutes, or 3 hours after the start when no end is known. */
const leaveBy = (c: RecorderClass) => (c.endsAt ? +c.endsAt + 30 * MIN : +c.startsAt + 180 * MIN);

/** The recorder has this class: given out, and not past its leave time plus the upload (so a stuck row lets go). */
export const recorderHas = (c: RecorderClass, now: Date) => BUSY.has(c.status) && +now < leaveBy(c) + UPLOAD_MIN * MIN;

/** What the VM should be now: on, off, or as it is (null), which is on between classes less than an hour apart. */
function wanted(now: Date, classes: RecorderClass[]) {
  const t = +now;
  const waiting = classes.filter((c) => c.status === "scheduled");
  const due = waiting.some((c) => +c.startsAt - START_BEFORE_MIN * MIN <= t && t <= +c.startsAt + HAND_OUT_MIN * MIN);
  if (due || classes.some((c) => recorderHas(c, now))) return "on";
  return waiting.some((c) => +c.startsAt > t && +c.startsAt - t <= KEEP_ON_MIN * MIN) ? null : "off";
}

/** A class's restart that began and hasn't got as far as the start, with no report since. */
export const restarting = (c: RecorderClass, now: Date) => recorderHas(c, now) && !!c.restartAt && !c.restartedAt && !(c.reportedAt && c.reportedAt > c.restartAt);

/**
 * What to do with the VM now: start it, deallocate it, or leave it as it is (null). Deallocated only after the day's last
 * class (ADR-0008): none starting, in the waiting room, recording or uploading, and none starting in the next hour; or
 * as the first half of a restart (#129), which Azure's role allows only as deallocate, then start.
 */
export function recorderAction(now: Date, classes: RecorderClass[], powerState: string): "start" | "deallocate" | null {
  if (powerState === DEALLOCATING) return null; // wait: it can be started once it is deallocated
  if (classes.some((c) => restarting(c, now))) return powerState === DEALLOCATED ? "start" : "deallocate";
  const want = wanted(now, classes);
  if (want === "on") return powerState === RUNNING || powerState === "PowerState/starting" ? null : "start";
  return want === "off" && powerState !== DEALLOCATED ? "deallocate" : null;
}

/** Minutes since the recorder was last heard of, not counting before its restart or while the worker wasn't watching. */
const silentMin = (c: RecorderClass, now: Date, watchingSince: Date) => (+now - Math.max(+(c.reportedAt ?? 0), +(c.restartAt ?? 0), +watchingSince)) / MIN;

/** The recorder has stopped in the middle of this class (no report for 5 minutes, or its VM is off): restart it, once. */
export const needsRestart = (c: RecorderClass, now: Date, powerState: string, watchingSince: Date) =>
  recorderHas(c, now) && !c.restartAt && (GONE_OFF.has(powerState) || silentMin(c, now, watchingSince) >= SILENT_MIN);

/** Why a class the recorder has can't be finished any more, else null. */
export function recorderLost(c: RecorderClass, now: Date, watchingSince: Date) {
  if (!BUSY.has(c.status)) return null;
  if (!recorderHas(c, now)) return "the recorder took too long to finish";
  return c.restartAt && silentMin(c, now, watchingSince) >= GIVE_UP_MIN ? "the recorder stopped working during the class" : null;
}

/**
 * How a class nobody took ends, once its link can't be given out any more; null before that. D9: skipped when a class
 * that started no later had the recorder up to then (`others`: the classes it has or had): overlapped, or over by this
 * one's start and still being finished. Else failed, also when the recorder came up only for a later class.
 */
export function missedEnd(c: RecorderClass, now: Date, others: RecorderClass[]) {
  const closes = +c.startsAt + HAND_OUT_MIN * MIN;
  if (+now <= closes) return null;
  // The recorder asks for its next class every 30 s, so one it finished in the last minute still kept it from this one.
  const before = others.filter((o) => +o.startsAt <= +c.startsAt && (BUSY.has(o.status) || +(o.reportedAt ?? 0) >= closes - MIN));
  if (before.some((o) => +(o.endsAt ?? +o.startsAt + 180 * MIN) > +c.startsAt)) return { status: "skipped" as const, reason: "not recorded: overlapped" };
  if (before.length) return { status: "skipped" as const, reason: "the recorder was still busy with the class before" };
  return { status: "failed" as const, reason: "the recorder didn't start in time" };
}

/** Minutes the VM may take to do as asked before the Student is told: a start is needed by the class's start. */
export const TELL_AFTER_MIN = { start: START_BEFORE_MIN, deallocate: 30 };

/** What the VM is still to do, whatever Azure answered to it: null when it is as wanted, or the recorder is reporting. */
export function vmTrying(now: Date, classes: RecorderClass[], powerState: string): "start" | "deallocate" | null {
  const want = wanted(now, classes);
  if (want === "off") return powerState === DEALLOCATED ? null : "deallocate";
  const reporting = classes.some((c) => recorderHas(c, now) && c.reportedAt && +now - +c.reportedAt < SILENT_MIN * MIN);
  return want === "on" && powerState !== RUNNING && !reporting ? "start" : null;
}
