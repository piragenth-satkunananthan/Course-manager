// The recorder agent's own logic (#127, spec #124 D7, D8, D11; ADR-0008), run in bash as on the recorder: Zoom's states
// from the #125 test's real window titles and OCR text, the Zoom link it opens, when it leaves, when it starts a new part,
// and the upload to Drive against a fake app and a fake Drive. No Zoom, no desktop, no real Drive.
import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const LIB = join(process.cwd(), "recorder/lib.sh");
const run = promisify(execFile);
/** Calls one function of recorder/lib.sh and gives back what it printed. */
const lib = async (env: Record<string, string>, ...args: string[]) =>
  (
    await run("bash", ["-c", 'source "$0" && "$@"', LIB, ...args], {
      env: { NODE_ENV: "test", PATH: process.env.PATH, ...env },
    })
  ).stdout.replace(/\n$/, "");
const fn = (...args: string[]) => lib({}, ...args);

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

describe("finish: upload to Drive, report, delete the local file", () => {
  let dir: string;
  let server: Server;
  let base: string;
  let statuses: unknown[];
  let doneAnswers: number[]; // what the app answers done, in turn; then 204
  let uploadAsk: unknown;
  let uploadAnswers: [number, string][]; // what the app answers the upload request, in turn; then 200
  let auth: (string | undefined)[];
  let drive: {
    received: Buffer;
    failOnce: boolean;
    gone: boolean;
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
    doneAnswers = [];
    uploadAsk = null;
    uploadAnswers = [];
    auth = [];
    drive = {
      received: Buffer.alloc(0),
      failOnce: false,
      gone: false,
      puts: [],
    };
    server = createServer(async (req, res) => {
      const data = await body(req);
      const url = req.url ?? "";
      if (url.startsWith("/api/recorder/"))
        auth.push(req.headers.authorization);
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
        return res
          .writeHead((s.status === "done" && doneAnswers.shift()) || 204)
          .end();
      }
      if (req.method === "PUT" && url === "/drive/session-1") {
        const range = String(req.headers["content-range"]);
        drive.puts.push(range);
        if (drive.gone) return res.writeHead(404).end();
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
  });
  const video = (bytes: number) => {
    const f = join(dir, "class.mp4");
    writeFileSync(
      f,
      Buffer.from(Array.from({ length: bytes }, (_, i) => i % 251)),
    );
    return f;
  };

  it("asks the app for an upload, puts the file in 256 KiB chunks, reports done with the Drive file, then deletes it", async () => {
    const f = video(2 * CHUNK + 1000);
    await lib(env(), "finish", "c1", f, "CS2010 2026-12-21 10-00 Lecture.mp4");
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
    await lib(env(), "finish", "c1", f, "x.mp4");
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
    await lib(env(), "finish", "c1", f, "x.mp4");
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
    await lib(env(), "finish", "c1", f, "x.mp4");
    expect(statuses).toEqual([
      { status: "uploading" },
      { status: "done", driveFileId: "drive-file-1" },
    ]);
    expect(existsSync(f)).toBe(false);
  });

  it("says Drive isn't connected when the app has no Drive connection, and keeps the file", async () => {
    uploadAnswers = [[409, JSON.stringify({ error: "drive_not_connected" })]];
    const f = video(1000);
    await lib(env(), "finish", "c1", f, "x.mp4");
    expect(statuses).toEqual([
      { status: "uploading" },
      { status: "failed", error: "Google Drive isn't connected" },
    ]);
    expect(drive.puts).toEqual([]);
    expect(existsSync(f)).toBe(true);
  });

  it("keeps the Drive file id when the app doesn't take done, and sends it again later", async () => {
    doneAnswers = [503, 503, 503, 503, 503];
    mkdirSync(join(dir, "c1"));
    const f = join(dir, "c1", "class.mp4");
    writeFileSync(f, Buffer.alloc(1000));
    await lib(env(), "finish", "c1", f, "x.mp4");
    expect(existsSync(f)).toBe(true);
    expect(readFileSync(`${f}.drive-file-id`, "utf8").trim()).toBe(
      "drive-file-1",
    );

    statuses = [];
    await lib(env(), "resend_done", dir);
    expect(statuses).toEqual([{ status: "done", driveFileId: "drive-file-1" }]);
    expect(existsSync(join(dir, "c1"))).toBe(false);
  });

  it("stops sending done again once the app says no, and keeps the recording for a look", async () => {
    mkdirSync(join(dir, "c1"));
    const f = join(dir, "c1", "class.mp4");
    writeFileSync(f, Buffer.alloc(1000));
    writeFileSync(`${f}.drive-file-id`, "drive-file-1\n");
    doneAnswers = [409];
    await lib(env(), "resend_done", dir);
    await lib(env(), "resend_done", dir);
    expect(statuses).toEqual([{ status: "done", driveFileId: "drive-file-1" }]);
    expect(existsSync(f)).toBe(true);
  });

  it("never prints the token or the upload address", async () => {
    const f = video(1000);
    const out = await lib(env(), "finish", "c1", f, "x.mp4");
    expect(out).not.toContain("recorder-token-123");
    expect(out).not.toContain("session-1");
  });
});

// ffmpeg isn't on every machine the unit tests run on; the recorder image's build runs this too (agent.sh --self-check).
const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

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

  it("takes a single part as it is", async () => {
    await part(1, "320x240", 1);
    await fn("join_parts", dir, join(dir, "class.mp4"));
    expect(existsSync(join(dir, "class.mp4"))).toBe(true);
  }, 30_000);
});
