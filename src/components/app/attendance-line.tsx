// "Attendance: 86% · min 80% · You can miss 4 more" under an active Course's header (#51; design M2 Attendance).
// Amber and red always carry an icon and a word, never colour alone.
import { OctagonX, TriangleAlert } from "lucide-react";
import type { AttendanceNumbers } from "@/server/domain/attendance";

export function AttendanceLine({ a }: { a: AttendanceNumbers & { minPercent: number } }) {
  const rate = a.ratePercent === null ? "No marks yet" : `${a.ratePercent}%`;
  const miss = a.canMiss === null ? null : a.canMiss < 0 ? "The minimum can't be reached" : `You can miss ${a.canMiss} more`;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <span>
        Attendance: {rate} · min {a.minPercent}%{miss && ` · ${miss}`}
      </span>
      {a.state === "amber" && (
        <span className="inline-flex items-center gap-1 rounded-sm bg-warning-subtle px-1.5 font-medium text-warning">
          <TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" />
          Close
        </span>
      )}
      {a.state === "red" && (
        <span className="inline-flex items-center gap-1 rounded-sm bg-destructive-subtle px-1.5 font-medium text-destructive">
          <OctagonX size={16} strokeWidth={1.75} aria-hidden="true" />
          Below the minimum
        </span>
      )}
    </p>
  );
}
