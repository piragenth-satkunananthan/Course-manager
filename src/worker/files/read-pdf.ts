// Reads a PDF's text (#134) in a child process: it comes from someone else, so a file that crashes, hangs or fills the
// memory ends as "failed" and messages and reminders carry on.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as z from "zod";

const HEAP_MB = 128;
const TIMEOUT_MS = 60_000;
const MAX_ANSWER = 1_000_000; // bytes; 60,000 characters of text are far less

const Answer = z.union([z.strictObject({ text: z.string(), truncated: z.boolean() }), z.strictObject({ problem: z.enum(["no_text", "failed"]) })]);
/** `no_text`: a scan. `failed`: damaged, password-protected, too big to read, or it took too long. */
export type PdfText = z.infer<typeof Answer>;

// In the image both are built files next to each other; in tests and `tsx` runs both are TypeScript.
const built = !import.meta.url.endsWith(".ts");
const SCRIPT = fileURLToPath(new URL(built ? "./read-pdf-child.js" : "./read-pdf-child.ts", import.meta.url));

export function readPdf(bytes: Uint8Array, { script = SCRIPT, timeoutMs = TIMEOUT_MS } = {}): Promise<PdfText> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${HEAP_MB}`, ...(built ? [] : ["--import", "tsx"]), script], {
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
