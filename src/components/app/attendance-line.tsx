// "Attendance: 86% · min 80% · You can miss 4 more" under an active Course's header (#51; design M2 Attendance).
// Amber and red always carry an icon and a word, never colour alone.
import { OctagonX, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { AttendanceNumbers } from "@/server/domain/attendance";

/** With `href` (the Course page, #52), the numbers link to the Attendance page for that Course. */
export function AttendanceLine({ a, href }: { a: AttendanceNumbers & { minPercent: number; needsGroupPick?: boolean }; href?: string }) {
  const rate = a.ratePercent === null ? "No marks yet" : `${a.ratePercent}%`;
  const miss = a.canMiss === null ? null : a.canMiss < 0 ? "The minimum can't be reached" : `You can miss ${a.canMiss} more`;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {href ? (
        <Link href={href} className="inline-flex min-h-11 items-center font-medium text-primary underline md:min-h-10">
          Attendance: {rate} · min {a.minPercent}%{miss && ` · ${miss}`}
        </Link>
      ) : (
        <span>
          Attendance: {rate} · min {a.minPercent}%{miss && ` · ${miss}`}
        </span>
      )}
      {a.state === "amber" && (
        <span className="inline-flex items-center gap-1 rounded-sm bg-warning-subtle px-1.5 font-medium text-warning">
          <TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" />
          Close
        </span>
      )}
      {a.needsGroupPick && <span className="basis-full text-muted-foreground">Pick your Session Group on the Course page so only your classes count.</span>}
      {a.state === "red" && (
        <span className="inline-flex items-center gap-1 rounded-sm bg-destructive-subtle px-1.5 font-medium text-destructive">
          <OctagonX size={16} strokeWidth={1.75} aria-hidden="true" />
          Below the minimum
        </span>
      )}
    </p>
  );
}
