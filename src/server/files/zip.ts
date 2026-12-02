// A small streaming zip writer for Export (#62; design M2 Export): entries are stored (no compression: PDFs, Office
// files and photos are compressed already), each followed by a data descriptor, so a file is streamed through without
// knowing its size or CRC first and is never held in memory. UTF-8 names: flag bit 11, plus Info-ZIP's Unicode Path
// extra field (0x7075), because some Linux builds of unzip ignore the flag. No new package.
// shortcut: no zip64, so the archive must stay under 4 GB; one Student's Attachments are far below that.
import { crc32 } from "node:zlib";

export type ZipEntry = { name: string; data: AsyncIterable<Uint8Array> };
const FLAGS = 0x0008 | 0x0800; // data descriptor follows; names are UTF-8

const u16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const bytes = (...parts: (number[] | Uint8Array)[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  return out;
};
// A fixed DOS date (1 Jan 2026) keeps archives reproducible; the real dates are in data.json.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/** Yields the archive's bytes for `entries`, in order. An error from an entry's data ends the stream with that error. */
export async function* zipStream(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>): AsyncGenerator<Uint8Array> {
  const central: Uint8Array[] = [];
  let offset = 0;
  let count = 0;
  for await (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const extra = bytes(u16(0x7075), u16(5 + name.length), [1], u32(crc32(name)), name);
    const local = bytes(u32(0x04034b50), u16(20), u16(FLAGS), u16(0), u16(DOS_TIME), u16(DOS_DATE), u32(0), u32(0), u32(0), u16(name.length), u16(extra.length), name, extra);
    yield local;
    let crc = 0;
    let size = 0;
    for await (const chunk of e.data) {
      crc = crc32(chunk, crc);
      size += chunk.length;
      yield chunk;
    }
    yield bytes(u32(0x08074b50), u32(crc), u32(size), u32(size));
    central.push(bytes(u32(0x02014b50), u16(20), u16(20), u16(FLAGS), u16(0), u16(DOS_TIME), u16(DOS_DATE), u32(crc), u32(size), u32(size), u16(name.length), u16(extra.length), u16(0), u16(0), u16(0), u32(0), u32(offset), name, extra));
    offset += local.length + size + 16;
    count++;
  }
  const dir = bytes(...central);
  yield dir;
  yield bytes(u32(0x06054b50), u16(0), u16(0), u16(count), u16(count), u32(dir.length), u32(offset), u16(0));
}
