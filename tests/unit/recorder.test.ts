// The recorder VM's start/stop decision (#127, spec #124 D1, D8): started 10 minutes before a class, deallocated only after
// the day's last class: none is being recorded and none starts in the next 60 minutes.
import { describe, expect, it } from "vitest";
import { recorderAction, type RecorderClass } from "@/server/domain/recorder";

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

  it("keeps it on while a class is being recorded, until its end + 30 minutes and an hour to upload", () => {
    for (const status of ["starting", "waiting_room", "recording", "uploading"] as const) {
      expect(recorderAction(at(200), [lecture({ status })], RUNNING)).toBeNull();
      expect(recorderAction(at(200), [lecture({ status })], OFF)).toBe("start");
    }
    expect(recorderAction(at(120 + 30 + 60 - 1), [lecture({ status: "recording" })], RUNNING)).toBeNull();
    expect(recorderAction(at(120 + 30 + 60), [lecture({ status: "recording" })], RUNNING)).toBe("deallocate");
  });

  it("keeps it on through a 2-hour class with nothing after it, though no class starts in the next hour", () => {
    for (const min of [16, 60, 119, 150]) expect(recorderAction(at(min), [lecture({ status: "recording" })], RUNNING)).toBeNull();
    expect(recorderAction(at(60), [lecture({ status: "waiting_room" })], RUNNING)).toBeNull();
    expect(recorderAction(at(60), [lecture({ status: "uploading" })], RUNNING)).toBeNull();
    expect(recorderAction(at(121), [lecture({ status: "done" })], RUNNING)).toBe("deallocate");
  });

  it("with no end time known, counts 3 hours from the start (D8)", () => {
    expect(recorderAction(at(180 + 60 - 1), [lecture({ status: "recording", endsAt: null })], RUNNING)).toBeNull();
    expect(recorderAction(at(180 + 60), [lecture({ status: "recording", endsAt: null })], RUNNING)).toBe("deallocate");
  });

  it("doesn't count a class that is done, failed, skipped or cancelled", () => {
    for (const status of ["done", "failed", "skipped", "cancelled"] as const) expect(recorderAction(at(-5), [lecture({ status })], RUNNING)).toBe("deallocate");
  });
});
