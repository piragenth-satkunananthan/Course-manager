// The Export zip writer (#62): local headers with data descriptors, CRCs from zlib, and a central directory that
// points at each entry; and an archive the system's unzip accepts.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { expect, it } from "vitest";
import { zipStream } from "@/server/files/zip";

async function* chunks(...parts: string[]) {
  for (const p of parts) yield new TextEncoder().encode(p);
}
async function build() {
  const out: Uint8Array[] = [];
  for await (const c of zipStream([{ name: "data.json", data: chunks('{"a":', "1}") }, { name: "files/விரிவுரை.pdf", data: chunks("%PDF-1.7 ", "body") }])) out.push(c);
  return Buffer.concat(out);
}

it("writes local headers, data descriptors with zlib CRCs, and a central directory", async () => {
  const zip = await build();
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(zip.readUInt16LE(eocd + 10)).toBe(2); // entries
  let at = zip.readUInt32LE(eocd + 16); // central directory offset
  for (const [name, content] of [["data.json", '{"a":1}'], ["files/விரிவுரை.pdf", "%PDF-1.7 body"]] as const) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    expect(zip.readUInt16LE(at + 8) & 0x0808).toBe(0x0808); // data descriptor + UTF-8 names
    const crc = zip.readUInt32LE(at + 16);
    expect(crc).toBe(crc32(content));
    expect(zip.readUInt32LE(at + 20)).toBe(Buffer.byteLength(content));
    const nameLen = zip.readUInt16LE(at + 28);
    expect(zip.subarray(at + 46, at + 46 + nameLen).toString("utf8")).toBe(name);
    const extraLen = zip.readUInt16LE(at + 30);
    expect(zip.readUInt16LE(at + 46 + nameLen)).toBe(0x7075); // Info-ZIP Unicode Path, for unzip builds that ignore bit 11
    const local = zip.readUInt32LE(at + 42);
    expect(zip.readUInt32LE(local)).toBe(0x04034b50);
    const dataAt = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    expect(zip.subarray(dataAt, dataAt + Buffer.byteLength(content)).toString()).toBe(content);
    expect(zip.readUInt32LE(dataAt + Buffer.byteLength(content))).toBe(0x08074b50);
    at += 46 + nameLen + extraLen;
  }
});

it("makes an archive unzip accepts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  writeFileSync(join(dir, "x.zip"), await build());
  expect(execFileSync("unzip", ["-tq", join(dir, "x.zip")]).toString()).toMatch(/No errors detected/);
  execFileSync("unzip", ["-q", join(dir, "x.zip"), "-d", join(dir, "out")]);
  expect(readFileSync(join(dir, "out", "data.json"), "utf8")).toBe('{"a":1}');
  expect(readFileSync(join(dir, "out", "files", "விரிவுரை.pdf"), "utf8")).toBe("%PDF-1.7 body"); // the Tamil name survives
});
