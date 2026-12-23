"use client";
// Present, Absent, Excused for one started class (#50; design-system §5's second one-tap exception). The pressed state
// shows at once and goes back with an error toast if the save fails; tapping the pressed one clears it, with no toast.
import { CircleCheck, CircleMinus, CircleX } from "lucide-react";
import { useRouter } from "next/navigation";
import { startTransition, useOptimistic } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { formatDate, SESSION_KIND_LABEL } from "@/lib/format";
import { attendanceKey, nextMark } from "@/lib/occurrence-key";
import { Attendance, type AttendanceStatus } from "@/shared/schemas/attendance";
import type { Occurrence } from "@/shared/schemas/timetable";

const CHOICES = [
  { status: "present", label: "Present", Icon: CircleCheck },
  { status: "absent", label: "Absent", Icon: CircleX },
  { status: "excused", label: "Excused", Icon: CircleMinus },
] as const;

export function AttendanceButtons({ o }: { o: Occurrence }) {
  const router = useRouter();
  const [mark, setMark] = useOptimistic<AttendanceStatus | null>(o.attendance);
  const key = attendanceKey(o);

  function tap(status: AttendanceStatus) {
    const next = nextMark(mark, status);
    startTransition(async () => {
      setMark(next);
      const res = next
        ? await apiFetch("/attendance", { method: "PUT", body: { ...key, status: next }, schema: Attendance })
        : await apiFetch(`/attendance?${new URLSearchParams(key)}`, { method: "DELETE" });
      if (!res.ok) return toastApiError(res.error); // the optimistic state ends with the transition: the old mark shows again
      router.refresh();
    });
  }

  return (
    <div role="group" aria-label={`Attendance for ${o.courseCode} ${SESSION_KIND_LABEL[o.kind]}, ${formatDate(o.date)}`} className="flex flex-wrap gap-2">
      {CHOICES.map(({ status, label, Icon }) => (
        <Button key={status} type="button" size="sm" variant={mark === status ? "default" : "outline"} aria-pressed={mark === status} onClick={() => tap(status)} className="min-h-11 min-w-11">
          <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
          {label}
        </Button>
      ))}
    </div>
  );
}
