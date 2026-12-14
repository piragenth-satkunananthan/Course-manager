// Run as a built file by file-text.test.ts: reads the file on stdin, of the kind named, the way the worker does in production.
import { buffer } from "node:stream/consumers";
import { readFile } from "../../src/worker/files/read-file";
console.log(JSON.stringify(await readFile(new Uint8Array(await buffer(process.stdin)), process.argv[2]!)));
