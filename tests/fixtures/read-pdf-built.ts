// Run as a built file by pdf-text.test.ts: reads the PDF on stdin the way the worker does in production.
import { buffer } from "node:stream/consumers";
import { readPdf } from "../../src/worker/files/read-pdf";
console.log(JSON.stringify(await readPdf(new Uint8Array(await buffer(process.stdin)))));
