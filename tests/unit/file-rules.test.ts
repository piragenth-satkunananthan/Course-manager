// Attachment file rules (#57): the allow-list and first bytes, the 20 MB edge, name cleaning, and Content-Disposition
// for Tamil and quoted names.
import { describe, expect, it } from "vitest";
import { cleanFileName, contentDisposition, fileProblem, kindOf, matchesMagic } from "@/server/files/rules";

describe("file rules", () => {
  it("allows PDF, Office files and photos, each checked by its first bytes; never SVG, HTML, video or zip", () => {
    const head = (...b: number[]) => new Uint8Array([...b, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 8));
    const ZIP = head(0x50, 0x4b, 0x03, 0x04);
    const OLE = head(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
    const PNG = head(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    const JPG = head(0xff, 0xd8, 0xff, 0xe0);
    const PDF = new TextEncoder().encode("%PDF-1.7");
    for (const [name, ok, wrong, type] of [
      ["a.docx", ZIP, PDF, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
      ["a.xlsx", ZIP, OLE, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
      ["a.pptx", ZIP, PNG, "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
      ["a.doc", OLE, ZIP, "application/msword"],
      ["a.xls", OLE, PDF, "application/vnd.ms-excel"],
      ["a.ppt", OLE, JPG, "application/vnd.ms-powerpoint"],
      ["a.png", PNG, JPG, "image/png"],
      ["a.JPG", JPG, PNG, "image/jpeg"],
      ["a.jpeg", JPG, PDF, "image/jpeg"],
    ] as const) {
      const k = kindOf(name)!;
      expect(k.contentType, name).toBe(type);
      expect(matchesMagic(k, ok), name).toBe(true);
      expect(matchesMagic(k, wrong), name).toBe(false);
    }
    expect(kindOf("a.pptx")!.inline).toBe(false); // Office files download
    expect(kindOf("a.png")!.inline).toBe(true); // photos and PDFs open in the browser
  });

  it("allows PDF by its first bytes", () => {
    const pdf = kindOf("Lecture 5.PDF")!;
    expect(pdf.contentType).toBe("application/pdf");
    expect(matchesMagic(pdf, new TextEncoder().encode("%PDF-1.7"))).toBe(true);
    expect(matchesMagic(pdf, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(false); // a PNG
    for (const n of ["a.svg", "a.html", "a.mp4", "a.zip", "a.exe", "pdf"]) expect(fileProblem(n, 10)).toBe("Only PDF, Word, Excel, PowerPoint and photo (PNG or JPG) Attachments can be added");
  });

  it("takes 20971520 bytes and refuses 20971521 or nothing", () => {
    expect(fileProblem("a.pdf", 20971520)).toBeNull();
    expect(fileProblem("a.pdf", 20971521)).toBe("Attachments must be 20 MB or smaller");
    expect(fileProblem("a.pdf", 0)).toBe("Attachments must be 20 MB or smaller");
  });

  it("cleans names", () => {
    expect(cleanFileName("C:\\Users\\me\\Lecture   5\u0007.pdf")).toBe("Lecture 5.pdf");
    expect(cleanFileName("../../etc/x.pdf")).toBe("x.pdf");
    const long = cleanFileName(`${"அ".repeat(300)}.pdf`);
    expect([...long]).toHaveLength(200);
    expect(long.endsWith(".pdf")).toBe(true);
  });

  it("writes Content-Disposition for Tamil and quoted names", () => {
    expect(contentDisposition("விரிவுரை 5.pdf", true)).toBe(`inline; filename="________ 5.pdf"; filename*=UTF-8''${encodeURIComponent("விரிவுரை 5.pdf")}`);
    expect(contentDisposition('Week "5" notes.pdf', false)).toBe(`attachment; filename="Week _5_ notes.pdf"; filename*=UTF-8''Week%20%225%22%20notes.pdf`);
  });
});
