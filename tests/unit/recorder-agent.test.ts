// The recorder agent's own logic (#127, spec #124 D7, D8, D11; ADR-0008), run in bash as on the recorder: Zoom's states
// from the #125 test's real window titles and OCR text, the Zoom link it opens, when it leaves, when it starts a new part,
// and the heartbeat, the upload to Drive and the recovery after a crash (#129) against a fake app and a fake Drive. No
// Zoom, no desktop, no real Drive.
import { execFile, execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

const LIB = join(process.cwd(), "recorder/lib.sh");
const run = promisify(execFile);
// The tests aren't root: what lib.sh runs as another user runs as this one, with that user's name in $AS, and chown does
// nothing. The image's build runs both for real (agent.sh --self-check).
const BIN = mkdtempSync(join(tmpdir(), "rec-bin-"));
const tool = (bin: string, name: string, text: string) => {
  writeFileSync(join(bin, name), `#!/bin/bash\n${text}\n`);
  chmodSync(join(bin, name), 0o755);
};
tool(BIN, "s6-setuidgid", 'export AS=$1; shift; exec "$@"');
tool(BIN, "chown", "exit 0");
afterAll(() => rmSync(BIN, { recursive: true, force: true }));
const PATH = `${BIN}:${process.env.PATH}`;
/** Calls one function of recorder/lib.sh and gives back what it printed. */
const lib = async (env: Record<string, string>, ...args: string[]) =>
  (
    await run("bash", ["-c", 'source "$0" && "$@"', LIB, ...args], {
      env: { NODE_ENV: "test", PATH, ...env },
    })
  ).stdout.replace(/\n$/, "");
const fn = (...args: string[]) => lib({}, ...args);
/** Runs a script with recorder/lib.sh loaded, as agent.sh does. */
const script = async (env: Record<string, string>, text: string) =>
  (
    await run("bash", ["-c", `source "$0"; ${text}`, LIB], {
      env: { NODE_ENV: "test", PATH, ...env },
    })
  ).stdout;

// ffmpeg isn't on every machine the unit tests run on; the recorder image's build runs this too (agent.sh --self-check).
const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("classify: Zoom's state, window titles first", () => {
  it("names the #125 test's real screens", async () => {
    expect(
      await fn(
        "classify",
        "join with computer audi test speaker",
        "Zoom Workplace|Meeting|Choose one of the audio conference options",
      ),
    ).toBe("audio_prompt");
    expect(
      await fn(
        "classify",
        "meeting signin course-manager (recorder)",
        "Zoom Workplace|Meeting",
      ),
    ).toBe("in_meeting");
    expect(
      await fn(
        "classify",
        "host has joined. we've let them know you're here",
        "Zoom Workplace|Meeting",
      ),
    ).toBe("waiting_room");
    expect(
      await fn("classify", "join a meeting sign in", "Zoom Workplace"),
    ).toBe("zoom_home");
    expect(await fn("classify", "", "Zoom Workplace|Leave meeting")).toBe(
      "removed_by_host",
    );
    expect(
      await fn("classify", "", "Zoom Workplace|The host ended this meeting"),
    ).toBe("ended_by_host"); // #125's second test: shown for 5 s
    expect(await fn("classify", "", "")).toBe("no_zoom_window");
  });

  it("knows the audio dialog by its title even when OCR misreads the button", async () => {
    expect(
      await fn(
        "classify",
        "",
        "Meeting|Choose one of the audio conference options",
      ),
    ).toBe("audio_prompt");
  });

  it("names a meeting with only its window titles, as while recording, when OCR isn't read at all", async () => {
    expect(await fn("classify", "", "Zoom Workplace|Meeting")).toBe(
      "in_meeting",
    );
    expect(await fn("classify", "", "Zoom Workplace")).toBe("unknown");
  });
});

describe("the recording starts when the recorder is let in", () => {
  // record_class itself, with Zoom's screens given one by one ("text;titles") and what it does written down.
  const AGENT = LIB.replace(/lib\.sh$/, "agent.sh");
  const AUDIO = "Meeting|Choose one of the audio conference options";
  const play = async (startsInMin: number, joining: string[], recording: string[]) => {
    const at = new Date(Date.now() + startsInMin * 60_000).toLocaleString("sv-SE", { timeZone: "Asia/Colombo" });
    const dir = mkdtempSync(join(tmpdir(), "recorder-join-"));
    const out = await script(
      { REC_DIR: dir, CLASS: JSON.stringify({ id: "c1", date: at.slice(0, 10), startTime: at.slice(11, 16), endTime: null, link: "x", joinAs: "x" }) },
      `eval "$(sed -n '/^record_class()/,/^}/p' ${AGENT})"
      CLASS_TZ=Asia/Colombo SHOT=$REC_DIR/shot AREA="1920 1080 0 0" LOST="" clock=$(command date +%s)
      joining=(${joining.map((s) => `'${s}'`).join(" ")}) recording=(${recording.map((s) => `'${s}'`).join(" ")}) phase=joining
      date() { if [[ $1 == +%s ]]; then echo "$clock"; else command date "$@"; fi; }
      sleep() { clock=$((clock + \${1%.*})); }
      log() { :; }; drive_name() { echo x; }; sync() { :; }; ours() { :; }; join_meeting() { :; }; leave_meeting() { :; }
      fullscreen() { :; }; screenshot() { :; }; desk() { :; }; split() { echo no; }; kill() { :; }
      look() { local s=\${joining[0]}; ((\${#joining[@]} > 1)) && joining=("\${joining[@]:1}"); TEXT=\${s%%;*} TITLES=\${s#*;}; }
      titles() { local n; n=$(cat "$REC_DIR/n" 2>/dev/null || echo 0); echo $((n + 1)) >"$REC_DIR/n"; echo "\${recording[n]:-Leave meeting}"; }
      set_status() { echo "status $2"; }; fail() { echo "failed: $1"; }; press_audio() { echo "audio"; }
      start_part() { PART=$((PART + 1)); echo "part $PART"; }; stop_part() { echo "stop"; }; drop_silent() { echo "drop before $2"; }
      finish() { echo "finish"; }
      record_class "$CLASS"`,
    );
    rmSync(dir, { recursive: true, force: true });
    return out.trim().split("\n");
  };

  it("waits through a blank screen and one it can't read, and starts once Zoom's audio dialog has been there", async () => {
    expect(await play(10, [";Meeting", "please wait;Meeting", "waiting room;Meeting", ";Meeting", `;${AUDIO}`, ";Meeting"], ["Meeting"])).toEqual(
      ["status starting", "status waiting_room", "audio", "part 1", "status recording", "stop", "finish"],
    );
  });

  it("never records before the class without that proof", async () => {
    expect((await play(10, [...Array<string>(60).fill("please wait;Meeting"), "meeting has ended;Meeting"], [])).join()).toMatch(/^status starting,failed:/);
  });

  it("records without it once the class has begun and it has looked like the meeting for a minute", async () => {
    expect(await play(-1, [";Meeting"], ["Meeting"])).toEqual(["status starting", "part 1", "status recording", "stop", "finish"]);
  });

  it("let in only after that: a new part, and the waiting goes; a later audio dialog changes nothing", async () => {
    expect(await play(-1, [";Meeting"], ["Meeting", AUDIO, "Meeting", AUDIO, "Meeting"])).toEqual(
      ["status starting", "part 1", "status recording", "audio", "stop", "part 2", "drop before 2", "audio", "stop", "finish"],
    );
  });

  it.runIf(hasFfmpeg)("drops only earlier parts in which nothing was heard", async () => {
    const dir = mkdtempSync(join(tmpdir(), "recorder-silent-"));
    const part = (n: number, sound: string) =>
      execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=64x64:rate=5", "-f", "lavfi", "-i", sound, "-t", "1", "-c:a", "aac", join(dir, `part-00${n}.mp4`)]);
    part(1, "anullsrc=r=48000:cl=stereo");
    part(2, "sine");
    part(3, "anullsrc=r=48000:cl=stereo"); // the one being recorded
    writeFileSync(join(dir, "part-000.mp4"), "not a video");
    await fn("drop_silent", dir, "3");
    expect(readdirSync(dir).sort()).toEqual(["part-000.mp4", "part-002.mp4", "part-003.mp4"]);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("the Student's smoothness and picture quality (#232)", () => {
  // start_part itself, with ffmpeg's arguments written down instead of a recording.
  const recorded = async (given: object | null) => {
    const dir = mkdtempSync(join(tmpdir(), "recorder-picture-"));
    tool(dir, "ffmpeg", `echo "$*" >"${dir}/args"`);
    tool(dir, "pactl", "echo sink");
    const write = given ? `picture_args '${JSON.stringify(given)}' >"$DIR/picture"; ` : "";
    await script({ PATH: `${dir}:${PATH}`, DIR: dir }, `${write}PART=0; start_part "640 360 0 0"; wait`);
    const args = readFileSync(join(dir, "args"), "utf8");
    rmSync(dir, { recursive: true, force: true });
    return [/-framerate (\S+)/.exec(args)?.[1], /-crf (\S+)/.exec(args)?.[1]].join(" ");
  };

  it("records as chosen", async () => {
    expect(await recorded({ fps: 15, quality: "standard" })).toBe("15 23");
    expect(await recorded({ fps: 25, quality: "high" })).toBe("25 18");
    expect(await recorded({ fps: 25, quality: "small" })).toBe("25 28");
  });

  it("records as Standard when the app doesn't say, or says what it doesn't know", async () => {
    expect(await recorded({})).toBe("15 23"); // an app from before #232
    expect(await recorded({ fps: 60, quality: "best" })).toBe("15 23");
    expect(await recorded({ fps: "25; x", quality: 7 })).toBe("15 23");
    expect(await recorded(null)).toBe("15 23"); // a class kept from before the update
  });
});

describe("mask_draw: the part of the screen OCR may not read", () => {
  it("blanks a found shared screen, so text on the host's slides can't look like Zoom's (the #125 false waiting_room)", async () => {
    expect(await fn("mask_draw", "1322 940 300 140")).toBe(
      "rectangle 300,140 1621,1079",
    );
  });
  it("blanks nothing when no share was found (the whole screen)", async () => {
    expect(await fn("mask_draw", "1920 1080 0 0")).toBe("");
  });
});

describe("zoom_url: the link Zoom opens (D7)", () => {
  it("joins under '<name> (recorder)' with the passcode as the link has it", async () => {
    expect(
      await fn(
        "zoom_url",
        "https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1",
        "Test Student (recorder)",
      ),
    ).toBe(
      "zoommtg://zoom.us/join?action=join&confno=12345678901&pwd=AbC.dEf1&uname=Test%20Student%20%28recorder%29",
    );
    expect(
      await fn(
        "zoom_url",
        "https://zoom.us/j/987654321?from=addon&pwd=xyz",
        "A",
      ),
    ).toBe(
      "zoommtg://zoom.us/join?action=join&confno=987654321&pwd=xyz&uname=A",
    );
    expect(await fn("zoom_url", "https://zoom.us/j/987654321", "A")).toBe(
      "zoommtg://zoom.us/join?action=join&confno=987654321&uname=A",
    );
  });
  it("takes every link the app takes: a #fragment, any case in the scheme and host, a port", async () => {
    for (const link of [
      "https://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1#success",
      "https://US06WEB.Zoom.us/j/12345678901?pwd=AbC.dEf1",
      "HTTPS://us06web.zoom.us/j/12345678901?pwd=AbC.dEf1",
      "https://us06web.zoom.us:443/j/12345678901?pwd=AbC.dEf1",
    ])
      expect(await fn("zoom_url", link, "A")).toBe(
        "zoommtg://zoom.us/join?action=join&confno=12345678901&pwd=AbC.dEf1&uname=A",
      );
  });
  it("encodes a name's UTF-8 bytes, whatever the locale", async () => {
    for (const locale of ["C.UTF-8", "C"])
      expect(
        await lib(
          { LC_ALL: locale },
          "zoom_url",
          "https://zoom.us/j/987654321",
          "José ம (recorder)",
        ),
      ).toBe(
        "zoommtg://zoom.us/join?action=join&confno=987654321&uname=Jos%C3%A9%20%E0%AE%AE%20%28recorder%29",
      );
  });
  it("refuses anything that isn't a Zoom meeting link, and passcodes with shell characters", async () => {
    for (const bad of [
      "https://zoom.us.evil.example/j/123456789",
      "https://zoom.us/w/123456789",
      "https://zoom.us/j/123456789?pwd=a;rm",
    ])
      await expect(fn("zoom_url", bad, "A")).rejects.toThrow();
  });
  it("logs only the meeting id's last two digits", async () => {
    const masked = await fn(
      "mask_url",
      "zoommtg://zoom.us/join?action=join&confno=12345678901&pwd=AbC.dEf1&uname=A",
    );
    expect(masked).toBe("meeting …01 (passcode: yes)");
  });
});

describe("D8: when it leaves", () => {
  const colombo = (iso: string) => String(Date.parse(`${iso}+05:30`) / 1000);
  it("leaves at the end time + 30 minutes, or 3 hours after the start with no end time", async () => {
    expect(await fn("leave_at", "2026-12-21", "10:00", "12:00")).toBe(
      colombo("2026-12-21T12:30:00"),
    );
    expect(await fn("leave_at", "2026-12-21", "10:00", "")).toBe(
      colombo("2026-12-21T13:00:00"),
    );
    expect(await fn("leave_at", "2026-12-21", "23:50", "23:59")).toBe(
      colombo("2026-12-22T00:29:00"),
    );
  });
  it("gives up the waiting room or a host who hasn't started 20 minutes after the start", async () => {
    expect(await fn("give_up_at", "2026-12-21", "10:00")).toBe(
      colombo("2026-12-21T10:20:00"),
    );
  });
});

describe("gave_up_reason: why it wasn't recorded, in the Student's words", () => {
  it("says what it last saw", async () => {
    expect(await fn("gave_up_reason", "waiting_room")).toBe(
      "not let in from the waiting room",
    );
    expect(await fn("gave_up_reason", "host_not_started")).toBe(
      "the host didn't start the meeting",
    );
    expect(await fn("gave_up_reason", "zoom_home")).toBe(
      "couldn't join the meeting",
    );
  });
});

describe("split: a new part when the shared screen's area changes", () => {
  it("splits once a new area is seen twice in a row, not on one odd screenshot", async () => {
    const share = "1322 940 300 140";
    const whole = "1920 1080 0 0";
    expect(await fn("split", share, share, share)).toBe("no");
    expect(await fn("split", share, share, whole)).toBe("no"); // a dark slide breaks the share into pieces once
    expect(await fn("split", share, whole, whole)).toBe("yes"); // the share stopped
    expect(await fn("split", whole, whole, share)).toBe("no");
    expect(await fn("split", whole, share, share)).toBe("yes"); // a share started
  });
  it("ignores a few pixels' difference", async () => {
    expect(
      await fn(
        "split",
        "1322 940 300 140",
        "1326 936 298 142",
        "1326 936 298 142",
      ),
    ).toBe("no");
  });
});

describe("drive_name: the recording's name in Drive (D5)", () => {
  it("is '<code> <date> <hh-mm> <kind>.mp4', with no slash a Course code may have", async () => {
    const j = (courseCode: string) =>
      JSON.stringify({
        courseCode,
        date: "2026-12-21",
        startTime: "10:00",
        kind: "Lecture",
      });
    expect(await fn("drive_name", j("CS2010"))).toBe(
      "CS2010 2026-12-21 10-00 Lecture.mp4",
    );
    expect(await fn("drive_name", j("CS/20\\10"))).toBe(
      "CS-20-10 2026-12-21 10-00 Lecture.mp4",
    );
  });
});

describe("the desktop can't hold the agent up (#129)", () => {
  it("a desktop command that never returns is ended, also one that ignores TERM", async () => {
    const t = Date.now();
    const out = await script(
      { RECORDER_DESK_S: "0.5" },
      `desk sleep 60; echo "$?"; desk bash -c 'trap "" TERM; while :; do sleep 0.1; done'; echo "$?"`,
    );
    expect(out).toBe("124\n137\n");
    expect(Date.now() - t).toBeLessThan(10_000);
  }, 20_000);

  // pgrep and pkill are swapped for ones that know only this test's process: a developer's own Zoom stays open.
  it.each([
    ["closes", "exec sleep 60", ""],
    ["doesn't close on TERM and is killed", `trap "" TERM; while :; do sleep 0.1; done`, "killing it"],
  ])("leave_meeting returns once Zoom has gone: one that %s", async (_, zoom, said) => {
    const out = await script(
      {},
      `bash -c '${zoom}' >/dev/null & Z=$!; command sleep 0.5
       pgrep() { kill -0 $Z 2>/dev/null; }; pkill() { local s=TERM; [[ $1 != -KILL ]] || s=KILL; kill -$s $Z 2>/dev/null; }
       sleep() { command sleep 0.02; }
       leave_meeting; command sleep 0.1; pgrep && echo "still there"; true`,
    );
    expect(out).toContain(said);
    expect(out).not.toContain("still there");
    if (!said) expect(out).toBe("");
  });

  it("ready_desktop waits for the screen and the sound, and starts the desktop again when one stays away", async () => {
    const out = await script(
      {},
      `desk() { echo "$1" >>/dev/stderr; [[ $1 != pactl || -n $up ]]; }; s6-svc() { echo "svc $*"; up=1; }
       sleep() { SECONDS=$((SECONDS + 10)); }
       ready_desktop 2>/dev/null; echo ready; ready_desktop 2>/dev/null`,
    );
    expect(out.match(/svc .*/g)).toEqual(["svc -r /run/service/svc-selkies"]);
    expect(out).toMatch(/ready\n$/);
  });
});

describe("a class with a fake app and a fake Drive", () => {
  let dir: string;
  let server: Server;
  let base: string;
  let statuses: { status: string; [k: string]: unknown }[];
  let statusAt: number[]; // when each came in
  let doneAnswers: (number | [number, string])[]; // what the app answers a status with a Drive file, in turn; then 204
  let lostAfter: number; // from this many statuses on, the class is no longer the recorder's: 409
  let slowMs: number; // how long the app takes to answer a status
  let answered: number; // statuses answered
  let uploadAsk: unknown;
  let uploadAnswers: [number, string][]; // what the app answers the upload request, in turn; then 200
  let auth: (string | undefined)[];
  let raw: { body: string; planted: unknown }[]; // every request to the app, as it came
  let drive: {
    received: Buffer;
    failOnce: boolean;
    gone: boolean;
    full: boolean;
    slowMs: number;
    puts: string[];
  };

  const body = (req: IncomingMessage) =>
    new Promise<Buffer>((ok) => {
      const parts: Buffer[] = [];
      req
        .on("data", (c: Buffer) => parts.push(c))
        .on("end", () => ok(Buffer.concat(parts)));
    });

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "rec-agent-"));
    writeFileSync(join(dir, "token"), "recorder-token-123\n");
    statuses = [];
    statusAt = [];
    doneAnswers = [];
    lostAfter = Infinity;
    slowMs = 0;
    answered = 0;
    uploadAsk = null;
    uploadAnswers = [];
    auth = [];
    raw = [];
    drive = {
      received: Buffer.alloc(0),
      failOnce: false,
      gone: false,
      full: false,
      slowMs: 0,
      puts: [],
    };
    server = createServer(async (req, res) => {
      const data = await body(req);
      const url = req.url ?? "";
      if (url.startsWith("/api/recorder/")) {
        auth.push(req.headers.authorization);
        raw.push({ body: data.toString(), planted: req.headers["x-planted"] });
      }
      if (req.method === "POST" && url === "/api/recorder/c1/upload") {
        uploadAsk = JSON.parse(data.toString());
        const answer = uploadAnswers.shift();
        if (answer)
          return res
            .writeHead(answer[0], { "content-type": "application/json" })
            .end(answer[1]);
        return res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ uploadUrl: `${base}/drive/session-1` }));
      }
      if (req.method === "POST" && url === "/api/recorder/c1/status") {
        const s = JSON.parse(data.toString());
        statuses.push(s);
        statusAt.push(Date.now());
        const lost = statuses.length > lostAfter;
        if (slowMs) await new Promise((ok) => setTimeout(ok, slowMs));
        answered++;
        const a = lost ? 409 : ((s.driveFileId && doneAnswers.shift()) ?? 204);
        const [code, text] = typeof a === "object" ? a : [a, ""];
        return res.writeHead(code).end(text);
      }
      if (req.method === "PUT" && url === "/drive/session-1") {
        const range = String(req.headers["content-range"]);
        drive.puts.push(range);
        if (drive.gone) return res.writeHead(404).end();
        if (drive.full)
          return res
            .writeHead(403)
            .end('{"error":{"errors":[{"reason":"storageQuotaExceeded"}]}}');
        if (drive.slowMs)
          await new Promise((ok) => setTimeout(ok, drive.slowMs));
        const total = Number(range.split("/")[1]);
        const m = /^bytes (\d+)-(\d+)\/\d+$/.exec(range);
        if (m) {
          // The second chunk is lost once, as on a dropped connection: Drive keeps nothing of it.
          if (drive.failOnce && Number(m[1]) > 0) {
            drive.failOnce = false;
            return res.writeHead(503).end();
          }
          expect(Number(m[1])).toBe(drive.received.length);
          drive.received = Buffer.concat([drive.received, data]);
        }
        if (drive.received.length === total)
          return res
            .writeHead(200, { "content-type": "application/json" })
            .end(JSON.stringify({ id: "drive-file-1", name: "x.mp4" }));
        return res
          .writeHead(
            308,
            drive.received.length
              ? { range: `bytes=0-${drive.received.length - 1}` }
              : {},
          )
          .end();
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await new Promise((ok) => server.close(ok));
    rmSync(dir, { recursive: true, force: true });
  });

  const CHUNK = 256 * 1024;
  const env = () => ({
    RECORDER_APP_URL: base,
    RECORDER_TOKEN_FILE: join(dir, "token"),
    RECORDER_CHUNK_BYTES: String(CHUNK),
    RECORDER_RETRY_S: "0",
    RECORDER_UPLOAD_PAUSES: "0 0 0",
  });
  /** The class's folder as the agent leaves it once the parts are together. */
  const video = (bytes: number, name = "x.mp4") => {
    mkdirSync(join(dir, "c1"));
    writeFileSync(join(dir, "c1", "unfinished"), `${name}\n`);
    const f = join(dir, "c1", "class.mp4");
    writeFileSync(
      f,
      Buffer.from(Array.from({ length: bytes }, (_, i) => i % 251)),
    );
    return f;
  };

  it("asks the app for an upload, puts the file in 256 KiB chunks, reports done with the Drive file, then deletes it", async () => {
    const f = video(2 * CHUNK + 1000, "CS2010 2026-12-21 10-00 Lecture.mp4");
    await lib(env(), "finish", join(dir, "c1"));
    expect(uploadAsk).toEqual({
      name: "CS2010 2026-12-21 10-00 Lecture.mp4",
      sizeBytes: 2 * CHUNK + 1000,
      mimeType: "video/mp4",
    });
    expect(drive.puts).toEqual([
      `bytes 0-${CHUNK - 1}/${2 * CHUNK + 1000}`,
      `bytes ${CHUNK}-${2 * CHUNK - 1}/${2 * CHUNK + 1000}`,
      `bytes ${2 * CHUNK}-${2 * CHUNK + 999}/${2 * CHUNK + 1000}`,
    ]);
    expect(
      drive.received.equals(
        Buffer.from(
          Array.from({ length: 2 * CHUNK + 1000 }, (_, i) => i % 251),
        ),
      ),
    ).toBe(true);
    expect(statuses).toEqual([
      { status: "uploading" },
      { status: "done", driveFileId: "drive-file-1" },
    ]);
    expect(existsSync(f)).toBe(false);
    expect(auth.every((a) => a === "Bearer recorder-token-123")).toBe(true);
  });

  it("after a failed chunk asks Drive what it has and goes on from there", async () => {
    drive.failOnce = true;
    const f = video(2 * CHUNK);
    await lib(env(), "finish", join(dir, "c1"));
    expect(drive.puts).toEqual([
      `bytes 0-${CHUNK - 1}/${2 * CHUNK}`,
      `bytes ${CHUNK}-${2 * CHUNK - 1}/${2 * CHUNK}`,
      `bytes */${2 * CHUNK}`,
      `bytes ${CHUNK}-${2 * CHUNK - 1}/${2 * CHUNK}`,
    ]);
    expect(drive.received.length).toBe(2 * CHUNK);
    expect(statuses).toEqual([
      { status: "uploading" },
      { status: "done", driveFileId: "drive-file-1" },
    ]);
    expect(existsSync(f)).toBe(false);
  });

  it("keeps the local file and reports failed when Drive never confirms", async () => {
    drive.gone = true;
    const f = video(1000);
    await lib(env(), "finish", join(dir, "c1"));
    expect(statuses).toEqual([
      { status: "uploading" },
      {
        status: "failed",
        error: "couldn't upload the recording to Google Drive",
      },
    ]);
    expect(readFileSync(f).length).toBe(1000);
  });

  it("asks the app again when it can't reach Google, then uploads", async () => {
    uploadAnswers = [
      [500, ""],
      [500, ""],
    ];
    const f = video(1000);
    await lib(env(), "finish", join(dir, "c1"));
    expect(statuses).toEqual([
      { status: "uploading" },
      { status: "done", driveFileId: "drive-file-1" },
    ]);
    expect(existsSync(f)).toBe(false);
  });

  it("says Drive isn't connected when the app has no Drive connection, and keeps the file", async () => {
    uploadAnswers = Array.from({ length: 4 }, () => [
      409,
      JSON.stringify({ error: "drive_not_connected" }),
    ]);
    const f = video(1000);
    await lib(env(), "finish", join(dir, "c1"));
    expect(statuses).toEqual([
      { status: "uploading" },
      { status: "failed", error: "Google Drive isn't connected" },
    ]);
    expect(drive.puts).toEqual([]);
    expect(existsSync(f)).toBe(true);
  });

  it("keeps the Drive file id when the app doesn't take done, and sends it again later", async () => {
    doneAnswers = [503, 503, 503, 503, 503];
    const f = video(1000);
    await lib(env(), "finish", join(dir, "c1"));
    expect(existsSync(f)).toBe(true);
    expect(
      JSON.parse(readFileSync(join(dir, "c1", "final.json"), "utf8")),
    ).toEqual({ status: "done", driveFileId: "drive-file-1" });

    statuses = [];
    await lib(env(), "resend_finals", dir);
    expect(statuses).toEqual([{ status: "done", driveFileId: "drive-file-1" }]);
    expect(existsSync(join(dir, "c1"))).toBe(false);
  });

  it("stops sending done again once the app says no, and keeps the recording for a look", async () => {
    const f = video(1000);
    writeFileSync(
      join(dir, "c1", "final.json"),
      '{"status":"done","driveFileId":"drive-file-1"}\n',
    );
    doneAnswers = [409];
    await lib(env(), "resend_finals", dir);
    await lib(env(), "resend_finals", dir);
    expect(statuses).toEqual([{ status: "done", driveFileId: "drive-file-1" }]);
    expect(existsSync(f)).toBe(true);
  });

  it("never prints the token or the upload address", async () => {
    video(1000);
    const out = await lib(env(), "finish", join(dir, "c1"));
    expect(out).not.toContain("recorder-token-123");
    expect(out).not.toContain("session-1");
  });

  describe("the heartbeat (#129)", () => {
    const beatEnv = () => ({ ...env(), RECORDER_BEAT_S: "0.2" });
    const names = () => statuses.map((s) => s.status);

    it("posts the current status again and again until the next one, also while the agent is busy with something else", async () => {
      await script(
        beatEnv(),
        "set_status c1 starting; sleep 1; set_status c1 recording; sleep 1; stop_beat",
      );
      const n = names();
      const first = n.indexOf("recording");
      expect(first).toBeGreaterThanOrEqual(3);
      expect(n.length - first).toBeGreaterThanOrEqual(3);
      expect(n.slice(0, first).every((x) => x === "starting")).toBe(true);
      expect(n.slice(first).every((x) => x === "recording")).toBe(true);
    });

    it("goes on during a long upload and between the tries", async () => {
      drive.slowMs = 2000;
      uploadAnswers = [[500, ""]];
      video(1000);
      await lib(
        { ...beatEnv(), RECORDER_UPLOAD_PAUSES: "2" },
        "finish",
        join(dir, "c1"),
      );
      expect(names().at(-1)).toBe("done");
      expect(names().filter((x) => x === "uploading").length).toBeGreaterThan(
        6,
      );
      const gaps = statusAt.slice(1).map((t, i) => t - statusAt[i]!);
      expect(Math.max(...gaps)).toBeLessThan(1500);
    }, 20_000);

    it("sends the last status only once the heartbeat on its way is answered, and nothing after it", async () => {
      slowMs = 1500;
      video(1000);
      const out = await script(
        beatEnv(),
        "set_status c1 uploading; sleep 1; stop_beat; echo stopped; sleep 1",
      );
      expect(out).toContain("stopped");
      expect(answered).toBe(2); // the first, and the one on its way when it was stopped
      expect(statuses.length).toBe(2);
      statuses = [];
      await script(
        beatEnv(),
        `set_status c1 uploading; sleep 1; send_final "${dir}/c1" "$(final_body "a reason")"; sleep 1`,
      );
      expect(statuses).toEqual([
        { status: "uploading" },
        { status: "uploading" },
        { status: "failed", error: "a reason" },
      ]);
    }, 20_000);

    it("stops when the agent dies, even killed", async () => {
      await expect(
        script(
          beatEnv(),
          "set_status c1 recording; sleep 1; kill -KILL $$",
        ),
      ).rejects.toThrow();
      await new Promise((ok) => setTimeout(ok, 500));
      const n = statuses.length;
      await new Promise((ok) => setTimeout(ok, 800));
      expect(n).toBeGreaterThanOrEqual(2);
      expect(statuses.length).toBe(n);
    });

    it("says the class is no longer the recorder's once the app answers 409, and posts nothing more", async () => {
      lostAfter = 2;
      const out = await script(
        beatEnv(),
        "set_status c1 recording; ours && echo mine; sleep 1.5; ours || echo lost; set_status c1 uploading; sleep 0.5",
      );
      expect(out).toMatch(/mine[\s\S]*lost/);
      expect(statuses.length).toBe(3);
    });

    it("starts again when only its own process was killed", async () => {
      await script(
        beatEnv(),
        "set_status c1 recording; kill -KILL $BEAT; sleep 0.2; ours || echo lost; sleep 0.7; ours; stop_beat",
      );
      expect(statuses.length).toBeGreaterThanOrEqual(3);
    });
  });

  describe("a failed upload (#129)", () => {
    const drives = (error: string): [number, string] => [
      409,
      JSON.stringify({ error }),
    ];
    const last = () => statuses.at(-1);

    it("waits 1 minute, 10 minutes and 1 hour by default", async () => {
      expect(await script({}, 'echo "$UPLOAD_PAUSES"')).toBe("60 600 3600\n");
    });

    it("asks for a new address each time, four times in all, then fails with the last error's reason", async () => {
      for (const [answers, reason] of [
        [
          [drives("drive_not_connected"), [500, ""], [500, ""]],
          "Google Drive is full",
        ],
        [[[500, ""], [500, ""], drives("drive_full")], "Google Drive is full"],
      ] as [[number, string][], string][]) {
        rmSync(join(dir, "c1"), { recursive: true, force: true });
        uploadAnswers = [...answers, drives("drive_full")];
        const f = video(1000);
        await lib(env(), "finish", join(dir, "c1"));
        expect(uploadAnswers).toEqual([]);
        expect(last()).toEqual({ status: "failed", error: reason });
        expect(existsSync(f)).toBe(true);
      }
      expect(drive.puts).toEqual([]);
    });

    it("tries again after the upload itself failed, and says when Drive filled up during it", async () => {
      drive.full = true;
      video(1000);
      await lib(env(), "finish", join(dir, "c1"));
      expect(drive.puts.length).toBe(4);
      expect(last()).toEqual({
        status: "failed",
        error: "Google Drive is full",
      });
    });

    it("doesn't upload again when only Drive's check of the file failed", async () => {
      doneAnswers = [drives("drive_not_connected")];
      video(1000);
      await lib(env(), "finish", join(dir, "c1"));
      expect(drive.puts.length).toBe(1);
      expect(statuses.map((s) => s.status)).toEqual([
        "uploading",
        "done",
        "uploading",
        "done",
      ]);
      expect(existsSync(join(dir, "c1"))).toBe(false);
    });

    it("stops at once when the class is no longer the recorder's, and keeps the file", async () => {
      uploadAnswers = [[409, ""]];
      const f = video(1000);
      await lib(env(), "finish", join(dir, "c1"));
      expect(statuses).toEqual([{ status: "uploading" }]);
      expect(existsSync(f)).toBe(true);
      expect(existsSync(join(dir, "c1", "unfinished"))).toBe(false);
    });

    it("stops waiting for the next try when a heartbeat is answered 409", async () => {
      uploadAnswers = [[500, ""]];
      lostAfter = 2;
      const f = video(1000);
      await lib(
        { ...env(), RECORDER_BEAT_S: "0.2", RECORDER_UPLOAD_PAUSES: "3600" },
        "finish",
        join(dir, "c1"),
      );
      expect(statuses.length).toBe(3);
      expect(existsSync(f)).toBe(true);
    });

    it("sends a failure the app didn't take again later", async () => {
      video(1000);
      const body = '"$(final_body "a reason")"';
      await script(
        { ...env(), RECORDER_APP_URL: "http://127.0.0.1:1" },
        `send_final "${dir}/c1" ${body}`,
      );
      await lib(env(), "resend_finals", dir);
      await lib(env(), "resend_finals", dir);
      expect(statuses).toEqual([{ status: "failed", error: "a reason" }]);
      expect(existsSync(join(dir, "c1", "class.mp4"))).toBe(true);
    });
  });

  describe("recover: a class the agent before this one didn't finish (#129)", () => {
    const stopped = {
      status: "failed",
      error:
        "the recorder stopped during the class; what was recorded is in Drive",
      driveFileId: "drive-file-1",
    };

    it("uploads what was put together and says the recorder stopped, with the Drive file", async () => {
      video(1000, "CS2010 2026-12-21 10-00 Lecture.mp4");
      await lib(env(), "recover", dir);
      expect(uploadAsk).toMatchObject({
        name: "CS2010 2026-12-21 10-00 Lecture.mp4",
      });
      expect(statuses).toEqual([{ status: "uploading" }, stopped]);
      expect(existsSync(join(dir, "c1"))).toBe(false);
    });

    it("says nothing was saved when there is no usable part", async () => {
      mkdirSync(join(dir, "c1"));
      writeFileSync(join(dir, "c1", "unfinished"), "x.mp4\n");
      writeFileSync(join(dir, "c1", "part-001.mp4"), "");
      await lib(env(), "recover", dir);
      await lib(env(), "recover", dir);
      expect(statuses).toEqual([
        { status: "uploading" },
        {
          status: "failed",
          error: "the recorder stopped during the class and nothing was saved",
        },
      ]);
    });

    it.each([
      ["Zoom stopped during the class; what was recorded is in Drive", "Zoom stopped during the class and nothing was saved"],
      ["the sound stopped during the class; what was recorded is in Drive", "the sound stopped during the class and nothing was saved"],
    ])("a class only partly recorded is failed with its own reason: %s", async (why, nothing) => {
      video(1000);
      await lib(env(), "finish", join(dir, "c1"), why);
      expect(statuses.at(-1)).toEqual({ status: "failed", error: why, driveFileId: "drive-file-1" });
      mkdirSync(join(dir, "c1"));
      writeFileSync(join(dir, "c1", "unfinished"), "x.mp4\n");
      await lib(env(), "finish", join(dir, "c1"), why);
      expect(statuses.at(-1)).toEqual({ status: "failed", error: nothing });
    });

    it("leaves alone a class already reported failed, and one whose last status waits to be sent again", async () => {
      const f = video(1000);
      rmSync(join(dir, "c1", "unfinished")); // reported failed: its file is kept a week
      mkdirSync(join(dir, "c2"));
      writeFileSync(join(dir, "c2", "unfinished"), "y.mp4\n");
      writeFileSync(join(dir, "c2", "class.mp4"), "video");
      writeFileSync(
        join(dir, "c2", "final.json"),
        '{"status":"done","driveFileId":"d2"}\n',
      );
      await lib(env(), "recover", dir);
      expect(statuses).toEqual([]);
      expect(existsSync(f)).toBe(true);
      expect(existsSync(join(dir, "c2", "class.mp4"))).toBe(true);
    });

    it("keeps the file through crashes during recovery, and gives up after three", async () => {
      const f = video(1000);
      const crash = { ...env(), RECORDER_BEAT_S: "0.1" };
      for (let i = 0; i < 3; i++)
        await expect(
          script(
            crash,
            `drive_put() { kill -KILL $$; sleep 1; }; recover "${dir}"`,
          ),
        ).rejects.toThrow();
      expect(readFileSync(f).length).toBe(1000);
      statuses = [];
      await script(crash, `drive_put() { kill -KILL $$; }; recover "${dir}"`);
      await script(crash, `drive_put() { kill -KILL $$; }; recover "${dir}"`);
      expect(statuses).toEqual([
        {
          status: "failed",
          error: "couldn't upload the recording to Google Drive",
        },
      ]);
      expect(existsSync(f)).toBe(true);
    });

    it("sends nothing more, and keeps the file, when the app has already failed the class", async () => {
      lostAfter = 0;
      const f = video(1000);
      await lib(env(), "recover", dir);
      await lib(env(), "recover", dir);
      expect(statuses).toEqual([{ status: "uploading" }]);
      expect(existsSync(f)).toBe(true);
    });

    // The whole path, with the real ffmpeg options: only the desktop's picture and sound are swapped for test ones.
    it.skipIf(!hasFfmpeg)(
      "a part whose ffmpeg was killed still reaches Drive as a normal, playable mp4",
      async () => {
        const bin = join(dir, "bin");
        mkdirSync(bin);
        mkdirSync(join(dir, "c1"));
        writeFileSync(join(dir, "c1", "unfinished"), "x.mp4\n");
        const real = execFileSync("bash", ["-c", "command -v ffmpeg"])
          .toString()
          .trim();
        tool(bin, "pactl", "echo sink");
        tool(
          bin,
          "ffmpeg",
          `[[ " $* " == *" x11grab "* ]] || exec ${real} "$@"
while [[ $1 != sink.monitor ]]; do shift; done; shift
exec ${real} -nostdin -loglevel error -re -f lavfi -i testsrc=size=640x360:rate=15 -re -f lavfi -i sine "$@"`,
        );
        const e = { ...env(), PATH: `${bin}:${PATH}` };
        await script(
          { ...e, DISPLAY: ":1" },
          `DIR="${dir}/c1" PART=0
           start_part "640 360 0 0"; sleep 5; stop_part; kill -0 $FF 2>/dev/null && echo alive
           start_part "640 360 0 0"; sleep 9; kill -KILL $FF; wait $FF; true`,
        );
        // Cut off in the middle of a write too, as when the VM goes.
        const cut = join(dir, "c1", "part-002.mp4");
        const bytes = readFileSync(cut);
        writeFileSync(cut, bytes.subarray(0, bytes.length - 3000));
        await lib(e, "recover", dir);
        expect(statuses.at(-1)).toMatchObject(stopped);
        expect(statuses.at(-1)!.durationSeconds).toBeGreaterThanOrEqual(8);

        const got = join(dir, "got.mp4");
        writeFileSync(got, drive.received);
        await run("ffmpeg", ["-nostdin", "-v", "error", "-i", got, "-f", "null", "-"]);
        expect(drive.received.indexOf("moov")).toBeLessThan(
          drive.received.indexOf("mdat"),
        );
        expect(drive.received.includes("moof")).toBe(false); // not fragmented
      },
      60_000,
    );
  });

  it.skipIf(!hasFfmpeg)(
    "with no sound to record, the picture still is, in a silent part that joins the others as they are (#129)",
    async () => {
      const bin = join(dir, "bin");
      mkdirSync(bin);
      mkdirSync(join(dir, "c1"));
      const real = execFileSync("bash", ["-c", "command -v ffmpeg"]).toString().trim();
      tool(bin, "pactl", `[[ -e "${dir}/sound" ]] && echo sink`);
      // The desktop's picture, and its sound when there is one, are test ones; the silent sound is lib.sh's own.
      tool(
        bin,
        "ffmpeg",
        `args=(); while (($#)); do case $1 in
x11grab) args+=(lavfi); shift ;; -draw_mouse | -framerate | -video_size) shift 2 ;; :1+*) args+=(testsrc=size=640x360:rate=15); shift ;;
pulse) args+=(lavfi); shift ;; sink.monitor) args+=(sine=r=48000,aformat=channel_layouts=stereo); shift ;;
*) args+=("$1"); shift ;; esac; done
[[ " \${args[*]} " == *" testsrc="* ]] && args=(-re "\${args[@]}")
exec ${real} "\${args[@]}"`,
      );
      writeFileSync(join(dir, "sound"), "");
      const e = { ...env(), PATH: `${bin}:${PATH}`, DISPLAY: ":1" };
      const out = await script(
        e,
        `DIR="${dir}/c1" PART=0
         start_part "640 360 0 0"; sleep 4; stop_part; echo "first: $PARTLY"
         rm "${dir}/sound"; start_part "640 360 0 0"; sleep 4; stop_part; echo "second: $PARTLY"
         join_parts "$DIR" "$DIR/class.mp4"; echo "rc $?"`,
      );
      expect(out).toMatch(/^first: $/m);
      expect(out).toMatch(/^second: the sound stopped during the class; what was recorded is in Drive$/m);
      expect(out).toMatch(/^rc 0$/m);
      const seconds = async (stream: string) =>
        Number((await run("ffprobe", ["-v", "error", "-select_streams", stream, "-show_entries", "stream=duration", "-of", "csv=p=0", join(dir, "c1", "class.mp4")])).stdout);
      expect(await seconds("v:0")).toBeGreaterThan(5);
      expect(Math.abs((await seconds("a:0")) - (await seconds("v:0")))).toBeLessThan(1.5);
    },
    30_000,
  );

  // Root's side against the desktop user, whom Zoom's strangers may have taken over. The folder itself is closed to that
  // user (the image's self-check tries it); these are what root would do with a file that got there, or that it must read.
  describe("nothing the desktop user can write runs or is read as root", () => {
    const planted = () => existsSync(join(dir, "planted"));
    const COMMAND = "a[$(touch planted)]";

    it("a command in tries doesn't run, and the class is still finished", async () => {
      video(1000);
      writeFileSync(join(dir, "c1", "tries"), `${COMMAND}\n`);
      await script(env(), `cd "${dir}"; recover "${dir}"`);
      expect(planted()).toBe(false);
      expect(statuses.at(-1)).toMatchObject({ driveFileId: "drive-file-1" });
    });

    it("a command in the numbers a hostile part or screenshot gives doesn't run", async () => {
      const bin = join(dir, "bin");
      mkdirSync(bin);
      mkdirSync(join(dir, "c1"));
      writeFileSync(join(dir, "c1", "part-001.mp4"), "x");
      const json = JSON.stringify({
        packets: [{}],
        streams: [{ width: "a[$(touch${IFS}planted)]", height: 1 }],
      });
      tool(bin, "ffprobe", `echo '${json}'`);
      const e = { ...env(), PATH: `${bin}:${PATH}` };
      const out = await script(
        e,
        `cd "${dir}"; join_parts "${dir}/c1" "${dir}/c1/class.mp4"; echo "rc $?"
         mask_draw "$(checked_area '${COMMAND} 1 1 1')"; checked_area "1322 940 300 140"`,
      );
      expect(planted()).toBe(false);
      expect(out).toBe("rc 2\n1322 940 300 140\n");
    });

    it("a command in Drive's Range header doesn't run", async () => {
      writeFileSync(join(dir, "f"), "x".repeat(10));
      await script(
        env(),
        `cd "${dir}"
         curl() { while [[ $1 != -D ]]; do shift; done; echo 'range: bytes=0-${COMMAND}' >"$2"; ((n++)); [[ -e asked ]] && { echo 404; return; }; touch asked; echo 308; }
         drive_put http://x f; true`,
      );
      expect(existsSync(join(dir, "asked"))).toBe(true);
      expect(planted()).toBe(false);
    });

    it("a body that starts with @ is sent as it is, not as the file it names", async () => {
      const secret = join(dir, "token");
      await lib(env(), "api", "POST", "/api/recorder/x/status", `@${secret}`);
      expect(raw.map((r) => r.body)).toEqual([`@${secret}`]);
    });

    it("curl takes no settings from a .curlrc", async () => {
      writeFileSync(join(dir, ".curlrc"), 'header = "x-planted: 1"\n');
      await lib(
        { ...env(), HOME: dir },
        "api",
        "GET",
        "/api/recorder/next",
      );
      expect(raw.map((r) => r.planted)).toEqual([undefined]);
    });

    it("a class id that isn't a plain name is refused as a folder", async () => {
      expect(await fn("class_dir", "/r", "0198-ab")).toBe("/r/0198-ab");
      for (const id of ["../etc", "a/b", ".", "", "null\n"])
        await expect(fn("class_dir", "/r", id)).rejects.toThrow();
    });

    it("ffmpeg records to a file root opened, and is given no path of its own", async () => {
      const bin = join(dir, "bin");
      mkdirSync(bin);
      mkdirSync(join(dir, "c1"));
      tool(bin, "pactl", "echo sink");
      tool(bin, "ffmpeg", 'echo "$AS $HOME: $*"');
      await script(
        { ...env(), PATH: `${bin}:${PATH}`, DISPLAY: ":1" },
        `DIR="${dir}/c1" PART=0; start_part "640 360 0 0"; wait $FF`,
      );
      const said = readFileSync(join(dir, "c1", "part-001.mp4"), "utf8");
      expect(said).toMatch(/^abc \/config: .* pipe:1\n$/);
      expect(said).not.toContain(dir);
    });

    it("only nobody opens what came from the desktop: parts, the joined file, screenshots", async () => {
      const bin = join(dir, "bin");
      mkdirSync(bin);
      for (const name of ["ffmpeg", "ffprobe", "magick", "tesseract"])
        tool(bin, name, `echo "\${AS:-root} ${name}" >>"${dir}/who"; [[ ${name} != ffprobe ]] || echo '{"packets":[{}],"streams":[{"width":2,"height":2}]}'`);
      mkdirSync(join(dir, "c1"));
      writeFileSync(join(dir, "c1", "unfinished"), "x.mp4\n");
      writeFileSync(join(dir, "c1", "part-001.mp4"), "x");
      const e = { ...env(), PATH: `${bin}:${PATH}` };
      await script(
        e,
        `join_parts "${dir}/c1" "${dir}/c1/joining.mp4"; echo video >"${dir}/c1/class.mp4"; finish "${dir}/c1"
         ocr_text s.png "1920 1080 0 0"; ocr_text s.png "1322 940 300 140"`,
      );
      const who = readFileSync(join(dir, "who"), "utf8").trim().split("\n");
      expect([...new Set(who)].sort()).toEqual([
        "nobody ffmpeg",
        "nobody ffprobe",
        "nobody magick",
        "nobody tesseract",
      ]);
    });

    it("the container starts with a new /config, the recordings on a volume of their own, and Azure's metadata service closed to it", () => {
      const unit = readFileSync(
        join(process.cwd(), "recorder/recorder.service"),
        "utf8",
      );
      expect(unit.match(/-v \S+:\/\S+/g)).toEqual([
        "-v recorder-state:/var/lib/recorder",
        "-v /etc/course-manager/recorder-token:/run/secrets/recorder-token:ro",
      ]);
      expect(unit).toContain("docker rm -f -v recorder\n"); // -v: the old container's /config goes with it
      expect(unit).toMatch(/^ExecStartPre=\/bin\/sh -ec 'for to in "169\.254\.169\.254" .*iptables -w -I DOCKER-USER -d \$\$to -j DROP; done'$/m);
    });
  });

  it("stop_leftovers ends what an agent that died left running", async () => {
    const pid = join(dir, "pid");
    await script({}, `setsid bash -c 'echo $$ >"${pid}"; sleep 60 & kill -KILL $$' >/dev/null 2>&1; true`);
    const group = readFileSync(pid, "utf8").trim();
    const alive = () => script({}, `kill -0 -- -${group} 2>/dev/null && echo yes; true`);
    expect(await alive()).toBe("yes\n");
    await lib({}, "stop_leftovers", pid);
    expect(await alive()).toBe("");
    expect(readFileSync(pid, "utf8").trim()).not.toBe(group);
  });

  it("clean_up deletes files kept a week, and the oldest sooner when the disk is nearly full, never an unfinished class's", async () => {
    const days = (n: number) => new Date(Date.now() - n * 86_400_000);
    for (const [id, age, file] of [
      ["week-old", 8.5, "class.mp4"],
      ["kept", 2, "class.mp4"],
      ["unfinished", 3, "unfinished"],
      ["waiting", 3, "final.json"],
    ] as const) {
      mkdirSync(join(dir, "r", id), { recursive: true });
      writeFileSync(join(dir, "r", id, file), "x");
      utimesSync(join(dir, "r", id), days(age), days(age));
    }
    const left = () =>
      ["week-old", "kept", "unfinished", "waiting"].filter((id) => existsSync(join(dir, "r", id)));
    await lib({ RECORDER_MIN_FREE_KB: "0" }, "clean_up", join(dir, "r"));
    expect(left()).toEqual(["kept", "unfinished", "waiting"]);
    await lib({ RECORDER_MIN_FREE_KB: "999999999999" }, "clean_up", join(dir, "r"));
    expect(left()).toEqual(["unfinished", "waiting"]);
  });
});

describe.skipIf(!hasFfmpeg)("join_parts: one file from the parts", () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "rec-parts-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const part = (n: number, size: string, seconds: number) =>
    run("ffmpeg", [
      "-nostdin",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc=size=${size}:rate=15`,
      "-f",
      "lavfi",
      "-i",
      "sine",
      "-t",
      String(seconds),
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      join(dir, `part-00${n}.mp4`),
    ]);
  const probe = async (f: string) =>
    (
      await run("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,width,height:format=duration",
        "-of",
        "json",
        f,
      ])
    ).stdout;

  it("puts parts of the same size one after another", async () => {
    await part(1, "640x360", 2);
    await part(2, "640x360", 1);
    await fn("join_parts", dir, join(dir, "class.mp4"));
    const p = JSON.parse(await probe(join(dir, "class.mp4")));
    expect(Number(p.format.duration)).toBeCloseTo(3, 0);
    expect(
      p.streams.map((s: { codec_type: string }) => s.codec_type).sort(),
    ).toEqual(["audio", "video"]);
  }, 30_000);

  it("fits parts of different sizes into the largest, as when a share starts mid-class", async () => {
    await part(1, "640x360", 1);
    await part(2, "320x240", 1);
    await fn("join_parts", dir, join(dir, "class.mp4"));
    const p = JSON.parse(await probe(join(dir, "class.mp4")));
    expect(
      p.streams.find((s: { codec_type: string }) => s.codec_type === "video"),
    ).toMatchObject({ width: 640, height: 360 });
    expect(Number(p.format.duration)).toBeCloseTo(2, 0);
  }, 30_000);

  it("doesn't follow a part that is a playlist naming another file", async () => {
    await part(1, "320x240", 1);
    renameSync(join(dir, "part-001.mp4"), join(dir, "other.mp4"));
    writeFileSync(
      join(dir, "part-001.mp4"),
      "ffconcat version 1.0\nfile 'other.mp4'\n",
    );
    const out = join(dir, "class.mp4");
    await expect(fn("join_parts", dir, out)).rejects.toMatchObject({ code: 2 });
    await part(2, "320x240", 2);
    await fn("join_parts", dir, out); // the real part is still taken
    expect(Number(JSON.parse(await probe(out)).format.duration)).toBeCloseTo(2, 0);
  }, 30_000);

  it("takes a single part as it is", async () => {
    await part(1, "320x240", 1);
    await fn("join_parts", dir, join(dir, "class.mp4"));
    expect(existsSync(join(dir, "class.mp4"))).toBe(true);
  }, 30_000);
});
