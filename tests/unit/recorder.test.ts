// The recorder VM's start/stop decision (#127, spec #124 D1, D8): started 10 minutes before a class, deallocated only after
// the day's last class: none is being recorded and none starts in the next 60 minutes.
import { describe, expect, it } from "vitest";
import { missedEnd, needsRestart, recorderAction, type RecorderClass, recorderLost, vmTrying } from "@/server/domain/recorder";

const START = new Date("2026-11-12T04:30:00Z"); // 10:00 in Colombo
const at = (min: number) => new Date(+START + min * 60_000);
const lecture = (over: Partial<RecorderClass> = {}): RecorderClass => ({ startsAt: START, endsAt: at(120), status: "scheduled", ...over });
const RUNNING = "PowerState/running";
const OFF = "PowerState/deallocated";

describe("recorderAction", () => {
  it("deallocates a VM left on when there are no classes, and leaves a deallocated or deallocating one", () => {
    expect(recorderAction(at(0), [], RUNNING)).toBe("deallocate");
    expect(recorderAction(at(0), [], "PowerState/stopped")).toBe("deallocate"); // stopped still costs; deallocated doesn't
    expect(recorderAction(at(0), [], OFF)).toBeNull();
    expect(recorderAction(at(0), [], "PowerState/deallocating")).toBeNull();
  });

  it("starts it 10 minutes before a class, not earlier", () => {
    expect(recorderAction(at(-11), [lecture()], OFF)).toBeNull();
    expect(recorderAction(at(-10), [lecture()], OFF)).toBe("start");
    expect(recorderAction(at(-10), [lecture()], RUNNING)).toBeNull();
    expect(recorderAction(at(-10), [lecture()], "PowerState/starting")).toBeNull();
  });

  it("still starts it up to 15 minutes after the start, while the link can be given out, then gives up", () => {
    expect(recorderAction(at(15), [lecture()], OFF)).toBe("start");
    expect(recorderAction(at(16), [lecture()], OFF)).toBeNull();
    expect(recorderAction(at(16), [lecture()], RUNNING)).toBe("deallocate");
  });

  it("keeps it on between classes less than 60 minutes apart, and deallocates when the next is further", () => {
    expect(recorderAction(at(-60), [lecture()], RUNNING)).toBeNull();
    expect(recorderAction(at(-61), [lecture()], RUNNING)).toBe("deallocate");
  });

  it("keeps it on while a class is being recorded, until its end + 30 minutes and four hours to upload", () => {
    for (const status of ["starting", "waiting_room", "recording", "uploading"] as const) {
      expect(recorderAction(at(200), [lecture({ status })], RUNNING)).toBeNull();
      expect(recorderAction(at(200), [lecture({ status })], OFF)).toBe("start");
    }
    expect(recorderAction(at(120 + 30 + 240 - 1), [lecture({ status: "recording" })], RUNNING)).toBeNull();
    expect(recorderAction(at(120 + 30 + 240), [lecture({ status: "recording" })], RUNNING)).toBe("deallocate");
  });

  it("keeps it on through a 2-hour class with nothing after it, though no class starts in the next hour", () => {
    for (const min of [16, 60, 119, 150]) expect(recorderAction(at(min), [lecture({ status: "recording" })], RUNNING)).toBeNull();
    expect(recorderAction(at(60), [lecture({ status: "waiting_room" })], RUNNING)).toBeNull();
    expect(recorderAction(at(60), [lecture({ status: "uploading" })], RUNNING)).toBeNull();
    expect(recorderAction(at(121), [lecture({ status: "done" })], RUNNING)).toBe("deallocate");
  });

  it("with no end time known, counts 3 hours from the start (D8)", () => {
    expect(recorderAction(at(180 + 240 - 1), [lecture({ status: "recording", endsAt: null })], RUNNING)).toBeNull();
    expect(recorderAction(at(180 + 240), [lecture({ status: "recording", endsAt: null })], RUNNING)).toBe("deallocate");
  });

  it("doesn't count a class that is done, failed, skipped or cancelled", () => {
    for (const status of ["done", "failed", "skipped", "cancelled"] as const) expect(recorderAction(at(-5), [lecture({ status })], RUNNING)).toBe("deallocate");
  });
});

const EVER = new Date(0); // the worker has been watching all along
const busy = (over: Partial<RecorderClass> = {}) => lecture({ status: "recording", reportedAt: at(30), ...over });

describe("a recorder that stops reporting (#129)", () => {
  it("is restarted after 5 minutes without a report, once for a class", () => {
    expect(needsRestart(busy(), at(34), RUNNING, EVER)).toBe(false);
    expect(needsRestart(busy(), at(35), RUNNING, EVER)).toBe(true);
    expect(needsRestart(busy({ restartAt: at(35) }), at(60), RUNNING, EVER)).toBe(false);
    expect(needsRestart(busy({ status: "done" }), at(60), RUNNING, EVER)).toBe(false);
  });

  it("is restarted at once when its VM has gone off under it, but not for a state that can't be read", () => {
    for (const off of [OFF, "PowerState/deallocating", "PowerState/stopped", "PowerState/stopping"]) expect(needsRestart(busy(), at(31), off, EVER)).toBe(true);
    for (const on of ["PowerState/starting", "unknown"]) expect(needsRestart(busy(), at(31), on, EVER)).toBe(false);
  });

  it("isn't counted while the worker itself wasn't running (the main VM may have been off)", () => {
    expect(needsRestart(busy(), at(60), RUNNING, at(58))).toBe(false);
    expect(needsRestart(busy(), at(63), RUNNING, at(58))).toBe(true);
  });

  it("restarts by deallocating, waiting until it is deallocated, then starting", () => {
    const c = busy({ restartAt: at(35), restartedAt: null });
    expect(recorderAction(at(35), [c], RUNNING)).toBe("deallocate");
    expect(recorderAction(at(36), [c], "PowerState/deallocating")).toBeNull();
    expect(recorderAction(at(37), [c], OFF)).toBe("start");
    const started = { ...c, restartedAt: at(37) };
    expect(recorderAction(at(38), [started], "PowerState/starting")).toBeNull();
    expect(recorderAction(at(39), [started], RUNNING)).toBeNull();
  });

  it("leaves the recorder alone when it reports again before the VM went down, and waits for one that is going down", () => {
    const c = busy({ restartAt: at(35), reportedAt: at(36) });
    expect(recorderAction(at(37), [c], RUNNING)).toBeNull();
    expect(recorderAction(at(37), [c], "PowerState/deallocating")).toBeNull();
    expect(recorderAction(at(38), [c], OFF)).toBe("start");
  });

  it("ends the class 15 minutes after the restart began with no report, or after its last report since", () => {
    const c = busy({ restartAt: at(35) });
    expect(recorderLost(c, at(49), EVER)).toBeNull();
    expect(recorderLost(c, at(50), EVER)).toBe("the recorder stopped working during the class");
    expect(recorderLost({ ...c, reportedAt: at(45) }, at(59), EVER)).toBeNull();
    expect(recorderLost({ ...c, reportedAt: at(45) }, at(60), EVER)).toBe("the recorder stopped working during the class");
    expect(recorderLost(busy(), at(60), EVER)).toBeNull(); // not restarted yet
    expect(recorderLost(lecture(), at(60), EVER)).toBeNull();
  });

  it("ends a class still reporting 4 hours after the recorder had to leave, so it can't keep the VM on", () => {
    expect(recorderLost(busy({ status: "uploading", reportedAt: at(389) }), at(389), EVER)).toBeNull();
    expect(recorderLost(busy({ status: "uploading", reportedAt: at(390) }), at(390), EVER)).toBe("the recorder took too long to finish");
    expect(needsRestart(busy({ reportedAt: at(300) }), at(390), RUNNING, EVER)).toBe(false);
  });
});

describe("a class the recorder never took (#129, D9)", () => {
  it("isn't missed while its link can still be given out", () => {
    expect(missedEnd(lecture(), at(15), [])).toBeNull();
    expect(missedEnd(lecture(), at(16), [])).toEqual({ status: "failed", reason: "the recorder didn't start in time" });
  });

  it("overlapped when another class had the recorder as its window closed", () => {
    const overlapped = { status: "skipped", reason: "not recorded: overlapped" };
    const other = (over: Partial<RecorderClass>) => lecture({ startsAt: at(-60), endsAt: at(60), status: "recording", reportedAt: at(16), ...over });
    expect(missedEnd(lecture(), at(16), [other({})])).toEqual(overlapped);
    expect(missedEnd(lecture(), at(17), [other({ status: "done", reportedAt: at(15) })])).toEqual(overlapped);
    expect(missedEnd(lecture(), at(17), [other({ status: "done", reportedAt: at(-5) })])).toMatchObject({ status: "failed" });
    expect(missedEnd(lecture(), at(120), [other({ startsAt: at(119), reportedAt: at(120) })])).toMatchObject({ status: "failed" }); // a later class
    // A class that starts later is never what it lost to: the recorder came up as this one's time closed, and took that one.
    expect(missedEnd(lecture(), at(17), [other({ startsAt: at(20) })])).toEqual({ status: "failed", reason: "the recorder didn't start in time" });
    expect(missedEnd(lecture(), at(16), [other({ startsAt: at(0), endsAt: at(30) })])).toEqual(overlapped);
    expect(missedEnd(lecture(), at(16), [other({ endsAt: null })])).toEqual(overlapped); // no end known: 3 hours
    expect(missedEnd(lecture(), at(16), [lecture({ status: "scheduled" })])).toMatchObject({ status: "failed" });
  });
});

describe("a class right after one the recorder is still busy with (#129)", () => {
  it("didn't overlap it, so it says what the recorder was doing", () => {
    const before = lecture({ startsAt: at(-120), endsAt: at(0), status: "uploading", reportedAt: at(16) });
    expect(missedEnd(lecture(), at(16), [before])).toEqual({ status: "skipped", reason: "the recorder was still busy with the class before" });
  });
});

describe("what the VM is still being asked to do (#129)", () => {
  it("is nothing once it is as wanted, or may stay as it is", () => {
    expect(vmTrying(at(0), [], OFF)).toBeNull();
    expect(vmTrying(at(-30), [lecture()], RUNNING)).toBeNull();
    expect(vmTrying(at(-5), [lecture()], RUNNING)).toBeNull();
  });

  it("is to deallocate until it is deallocated, and to start until it runs or the recorder reports", () => {
    for (const s of [RUNNING, "PowerState/deallocating", "unknown"]) expect(vmTrying(at(0), [], s)).toBe("deallocate");
    for (const s of [OFF, "PowerState/starting", "unknown"]) expect(vmTrying(at(-5), [lecture()], s)).toBe("start");
    expect(vmTrying(at(32), [busy()], "unknown")).toBeNull(); // Azure can't be read, but the recorder is working
    expect(vmTrying(at(36), [busy()], "unknown")).toBe("start");
  });
});
