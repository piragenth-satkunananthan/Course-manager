// Reads a PDF's (#134), Word or Excel file's (#135) text in a child process: it comes from someone else, so a file that crashes, hangs or fills the
// memory ends as "failed" and messages and reminders carry on.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as z from "zod";

const HEAP_MB = 128;
const MEMORY_KB = 200 * 1024; // everything, on top of an idle Node: a file's unpacked data is in buffers, which the heap limit doesn't count
const TIMEOUT_MS = 60_000;
const MAX_ANSWER = 1_000_000; // bytes; 60,000 characters of text are far less

const Pictures = z.array(z.number().int().positive());
const Answer = z.union([z.strictObject({ text: z.string(), truncated: z.boolean(), pictures: Pictures.optional() }), z.strictObject({ problem: z.enum(["no_text", "failed"]), pages: z.number().optional() })]);
const Looked = z.strictObject({ pictures: Pictures });
/** `pictures`: a PDF's pages with a large picture and little text (#234), or that may be one. `no_text`: a scan, of `pages` pages. `failed`: damaged, password-protected, too big to read, or it took too long. */
export type FileText = z.infer<typeof Answer>;

// In the image both are built files next to each other; in tests and `tsx` runs both are TypeScript, which
// Node runs itself: a compiler needs more memory than the reader may have.
const built = !import.meta.url.endsWith(".ts");
const READERS: Record<string, string> = { pdf: "read-pdf-child", docx: "read-office-child", xlsx: "read-office-child" };

// The limits are set by the system before the reader starts, so nothing in the file can lift them. An idle Node is
// measured first: what it claims differs by version and build (49 MB in the image, over 500 MB on some). If the
// container still runs out of memory, the score makes the system stop the reader, not the worker.
const IDLE_KB = 'console.log(/VmData:\\s+(\\d+)/.exec(require("fs").readFileSync("/proc/self/status", "utf8"))[1])';
const LIMITED = `echo 1000 > /proc/self/oom_score_adj; idle=$("$1" -e '${IDLE_KB}') && ulimit -d $((idle + ${MEMORY_KB})) && exec "$@"`;

/** `ext`: the file's kind. One with no reader, like an old .doc or .xls, is "failed" at once. */
export function readFile(bytes: Uint8Array, ext: string, o: { script?: string; timeoutMs?: number } = {}): Promise<FileText> {
  const reader = READERS[ext];
  return new Promise((resolve) => {
    if (!reader) return resolve({ problem: "failed" });
    const script = o.script ?? fileURLToPath(new URL(`./${reader}.${built ? "js" : "ts"}`, import.meta.url));
    const child = spawn("/bin/sh", ["-c", LIMITED, "sh", process.execPath, `--max-old-space-size=${HEAP_MB}`, ...(built ? [] : ["--experimental-strip-types"]), script], {
      env: {} as NodeJS.ProcessEnv, // none of the worker's secrets
      stdio: ["pipe", "pipe", "ignore"], // its errors could quote the file
      timeout: o.timeoutMs ?? TIMEOUT_MS,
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
      const [first = "", second] = out.split("\n");
      if (code !== 0 && second === undefined) return resolve({ problem: "failed" }); // ended before its answer was complete
      try {
        const answer = Answer.parse(JSON.parse(first));
        resolve(second && "text" in answer ? { ...answer, ...Looked.parse(JSON.parse(second)) } : answer);
      } catch {
        resolve({ problem: "failed" });
      }
    });
    child.stdin.end(bytes);
  });
}
