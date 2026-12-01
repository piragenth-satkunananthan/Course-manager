"use client";
// "Mark all shown as Present" on the To mark list (#54, decision A2), with a confirm naming the count and the Course
// filter. For catching up after Attendance ships mid-semester; every mark can still be changed afterwards.
import { CheckCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import * as z from "zod";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { apiFetch, toastApiError } from "@/lib/api-fetch";
import { plural } from "@/lib/format";

export function MarkRestPresent({ count, courseId, courseCode }: { count: number; courseId: string | null; courseCode: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  async function mark() {
    setPending(true);
    const res = await apiFetch("/attendance/bulk", { method: "POST", body: courseId ? { courseId } : {}, schema: z.object({ marked: z.number() }) });
    setPending(false);
    setOpen(false);
    if (!res.ok) return toastApiError(res.error);
    toast.success(`${plural(res.data.marked, "class", "classes")} marked Present`);
    router.refresh();
  }
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} className="max-md:w-full">
        <CheckCheck size={20} strokeWidth={1.75} aria-hidden="true" />
        Mark all shown as Present
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark {plural(count, "class", "classes")} {courseCode ? `in ${courseCode}` : "in all Courses"} as Present?</AlertDialogTitle>
            <AlertDialogDescription>Classes you&apos;ve already marked stay as they are. You can change any mark afterwards.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={pending} onClick={(e) => (e.preventDefault(), mark())}>Mark as Present</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
