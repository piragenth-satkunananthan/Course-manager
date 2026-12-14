// Small Word and Excel files for tests, written part by part, so each test shows the XML it is about.
import { crc32, deflateRawSync } from "node:zlib";

/** A part's .rels file: [id, type, target, "External"?]. */
export const rels = (...links: [id: string, type: string, target: string, mode?: string][]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.map(([id, type, target, mode]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ""}/>`).join("")}</Relationships>`;

/** The zip, compressed as Office does it. `main` is the part the file starts from. */
export function office(main: string, parts: Record<string, string | Buffer>): Uint8Array<ArrayBuffer> {
  const files: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, content] of Object.entries({ "_rels/.rels": rels(["r", "officeDocument", main]), ...parts })) {
    const data = Buffer.from(content);
    const packed = deflateRawSync(data);
    const sizes = Buffer.alloc(26); // version, flags, method, time, date, CRC, sizes, name length, extra length
    sizes.writeUInt16LE(20, 0);
    sizes.writeUInt16LE(8, 4);
    sizes.writeUInt32LE(crc32(data), 10);
    sizes.writeUInt32LE(packed.length, 14);
    sizes.writeUInt32LE(data.length, 18);
    sizes.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    list.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), sizes, place, Buffer.from(name));
    const file = [Buffer.from([0x50, 0x4b, 3, 4]), sizes, Buffer.from(name), packed];
    files.push(...file);
    at += file.reduce((n, b) => n + b.length, 0);
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(Object.keys(parts).length + 1, 8);
  end.writeUInt16LE(Object.keys(parts).length + 1, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...files, directory, end]));
}
