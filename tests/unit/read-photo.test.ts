import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PhotoRefused, photoReader } from "@/worker/files/read-photo";

let server: Server;
let base: string;
let asked: string[];
let sent: Buffer;
let urls: string[];
let answer: { status: number; where: string; polls: object[] };
const done = (content: string, words: object[] = []) => ({ status: "succeeded", analyzeResult: { content, pages: [{ words }] } });

beforeEach(async () => {
  asked = [];
  urls = [];
  server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const p of req) parts.push(p as Buffer);
    if (req.url!.startsWith("/metadata")) return res.end(JSON.stringify({ access_token: "from-the-vm", expires_on: "9999999999" }));
    asked.push(`${req.method} ${req.url!.split("?")[0]} ${req.headers.authorization}`);
    if (req.method === "POST") {
      sent = Buffer.concat(parts);
      urls.push(req.url!);
      return res.writeHead(answer.status, { "operation-location": answer.where }).end("the photo says 12 May");
    }
    if (req.method === "DELETE") return res.writeHead(204).end();
    res.end(JSON.stringify(answer.polls.length > 1 ? answer.polls.shift() : answer.polls[0]));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubEnv("AZURE_IMDS_URL", base);
  answer = { status: 202, where: `${base}/results/1`, polls: [{ status: "running" }, done("Exam 12 May")] };
});
afterEach(() => {
  vi.unstubAllEnvs();
  server.close();
});
const read = (o = {}) => photoReader(base, { everyMs: 1, ...o })!(new Uint8Array([1, 2, 3]));

it("is off without an address", () => expect(photoReader("")).toBeNull());

it("sends the photo with the VM's own token, waits, and deletes the result there", async () => {
  expect(await read()).toEqual({ text: "Exam 12 May", pages: 1, truncated: false, unsure: [] });
  expect([...sent]).toEqual([1, 2, 3]);
  expect(asked.map((a) => a.split(" ")[0])).toEqual(["POST", "GET", "GET", "DELETE"]);
  expect(asked.every((a) => a.endsWith("Bearer from-the-vm"))).toBe(true);
});

it("asks for the first pages of a file, or for the ones named", async () => {
  await read();
  await photoReader(base, { everyMs: 1 })!(new Uint8Array([1]), [3, 5]);
  expect(urls.map((u) => new URL(u, base).searchParams.get("pages"))).toEqual([null, "3,5"]);
});

it("names the codes, dates and times Azure isn't sure of, once each", async () => {
  answer.polls = [done("x", [{ content: "KLM2041", confidence: 0.4 }, { content: "KLM2041", confidence: 0.5 }, { content: "Hall", confidence: 0.1 }, { content: "9.00", confidence: 0.99 }])];
  expect((await read()).unsure).toEqual(["KLM2041"]);
});

it("keeps 60,000 characters", async () => {
  answer.polls = [done("a".repeat(60_001))];
  const r = await read();
  expect([r.text.length, r.truncated]).toEqual([60_000, true]);
});

it.each([400, 403, 413, 415])("a %i won't get better by trying again, and its text isn't repeated", async (status) => {
  answer.status = status;
  const e = await read().catch((x: Error) => x);
  expect(e).toBeInstanceOf(PhotoRefused);
  expect((e as Error).message).not.toContain("May");
});

it.each([429, 503])("a %i can be tried again", async (status) => {
  answer.status = status;
  const e = await read().catch((x: Error) => x);
  expect(e).toBeInstanceOf(Error);
  expect(e).not.toBeInstanceOf(PhotoRefused);
});

it("never sends the token to another address", async () => {
  answer.where = "http://elsewhere.example/results/1";
  await expect(read()).rejects.toThrow("another address");
  expect(asked).toHaveLength(1);
});

it("gives up in time, and still deletes the result", async () => {
  answer.polls = [{ status: "running" }];
  await expect(read({ timeoutMs: 20 })).rejects.toThrow("in time");
  expect(asked.at(-1)).toContain("DELETE");
});
