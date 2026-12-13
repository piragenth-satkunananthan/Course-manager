// Reads a PDF's text (#134) in a child process: it comes from someone else, so a file that crashes, hangs or fills the
// memory ends as "failed" and messages and reminders carry on.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as z from "zod";

const HEAP_MB = 128;
const MEMORY_KB = 200 * 1024; // everything, on top of an idle Node: a PDF's unpacked streams are buffers, which the heap limit doesn't count
const TIMEOUT_MS = 60_000;
const MAX_ANSWER = 1_000_000; // bytes; 60,000 characters of text are far less

const Answer = z.union([z.strictObject({ text: z.string(), truncated: z.boolean() }), z.strictObject({ problem: z.enum(["no_text", "failed"]) })]);
/** `no_text`: a scan. `failed`: damaged, password-protected, too big to read, or it took too long. */
export type PdfText = z.infer<typeof Answer>;

// In the image both are built files next to each other; in tests and `tsx` runs both are TypeScript, which
// Node runs itself: a compiler needs more memory than the reader may have.
const built = !import.meta.url.endsWith(".ts");
const SCRIPT = fileURLToPath(new URL(built ? "./read-pdf-child.js" : "./read-pdf-child.ts", import.meta.url));

// The limits are set by the system before the reader starts, so nothing in the file can lift them. An idle Node is
// measured first: what it claims differs by version and build (49 MB in the image, over 500 MB on some). If the
// container still runs out of memory, the score makes the system stop the reader, not the worker.
const IDLE_KB = 'console.log(/VmData:\\s+(\\d+)/.exec(require("fs").readFileSync("/proc/self/status", "utf8"))[1])';
const LIMITED = `echo 1000 > /proc/self/oom_score_adj; idle=$("$1" -e '${IDLE_KB}') && ulimit -d $((idle + ${MEMORY_KB})) && exec "$@"`;

export function readPdf(bytes: Uint8Array, { script = SCRIPT, timeoutMs = TIMEOUT_MS } = {}): Promise<PdfText> {
  return new Promise((resolve) => {
    const child = spawn("/bin/sh", ["-c", LIMITED, "sh", process.execPath, `--max-old-space-size=${HEAP_MB}`, ...(built ? [] : ["--experimental-strip-types"]), script], {
      env: {} as NodeJS.ProcessEnv, // none of the worker's secrets
      stdio: ["pipe", "pipe", "ignore"], // its errors could quote the file
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (s: string) => {
      out += s;
      if (out.length > MAX_ANSWER) child.kill("SIGKILL");
    });
    child.stdin.on("error", () => undefined); // it ended before reading everything
    child.on("error", () => resolve({ problem: "failed" }));
    child.on("close", (code) => {
      if (code !== 0) return resolve({ problem: "failed" });
      try {
        resolve(Answer.parse(JSON.parse(out)));
      } catch {
        resolve({ problem: "failed" });
      }
    });
    child.stdin.end(bytes);
  });
}
