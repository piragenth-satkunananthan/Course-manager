// Settings → Your data (#61, #62): the space Attachments use (#121), and Export my data downloads one zip (data.json plus every Attachment). A plain link,
// not fetch, because the file can be large and the browser streams it straight to disk.
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { sizeLabel } from "@/shared/attachment-kinds";

export function DataSection({ used }: { used: number }) {
  return (
    <section id="data" aria-labelledby="data-heading" className="scroll-mt-4 rounded-md border border-border bg-card p-4 md:p-6">
      <h2 id="data-heading" className="text-title font-semibold">Your data</h2>
      <p className="mt-2 text-sm">Attachments use {sizeLabel(used)} of 3 GB.</p>
      <Button asChild variant="outline" className="mt-4">
        <a href="/api/v1/export" download>
          <Download size={20} strokeWidth={1.75} aria-hidden="true" />
          Export my data
        </a>
      </Button>
      <p className="mt-2 text-sm text-muted-foreground">
        One zip file: Semesters, Courses, classes, Assignments, Exams, Attendance, Notes with their Attachments, linked groups and the Activity Log. WhatsApp messages aren&apos;t included. The file isn&apos;t encrypted on your device.
      </p>
    </section>
  );
}
