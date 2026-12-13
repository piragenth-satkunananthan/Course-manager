// Builds a small real PDF for tests: each page is a list of texts with a position (points, from the bottom left).
// `sideways`: the same page as a scanner or Excel's landscape pages often store it, its text running up and the page turned to show it upright.
export type Placed = { x: number; y: number; text: string };
export function makePdf(pages: Placed[][], { sideways = false } = {}) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  pages.forEach((items, i) => {
    const stream = items.map((t) => `BT /F1 10 Tf ${sideways ? `0 1 -1 0 ${842 - t.y} ${t.x} Tm` : `${t.x} ${t.y} Td`} (${t.text.replace(/[\\()]/g, "\\$&")}) Tj ET`).join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${sideways ? "842 595] /Rotate 90" : "595 842]"} /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const offset = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return offset;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}
