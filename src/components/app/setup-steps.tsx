"use client";
// The setup wizard's frame (#63; design M2 Setup wizard): which step, where things go, Back / Next and Skip setup.
// Each step's content is an existing component, passed in as children.
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch, toastApiError } from "@/lib/api-fetch";

export const SETUP_STEPS = ["Semester", "Courses", "Classes", "Open Deadlines", "WhatsApp"] as const;

type Props = { step: number; empty: boolean; semesterName: string | null; rerun: boolean; children: React.ReactNode };

export function SetupSteps({ step, empty, semesterName, rerun, children }: Props) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const [pending, setPending] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false); // focus moves on Next and Back, not on arrival
    heading.current?.focus();
  }, [step]);

  async function save(setupStep: number | null) {
    setPending(true);
    const res = await apiFetch("/settings", { method: "PATCH", body: { setupStep } });
    setPending(false);
    if (!res.ok) toastApiError(res.error);
    return res.ok;
  }
  async function next() {
    if (step === 5) return finish();
    if (await save(step + 1)) router.push(`/setup?step=${step + 1}`);
  }
  async function finish() {
    if (!(await save(null))) return;
    toast.success("Setup done", rerun ? { description: "Archive your old Semester after its exams. Archiving unlinks its WhatsApp groups and erases their stored messages." } : undefined);
    router.push("/");
    router.refresh();
  }
  async function skip() {
    if (!(await save(null))) return;
    router.push("/");
    router.refresh();
  }

  const label = SETUP_STEPS[step - 1]!;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h1 className="text-2xl font-bold md:text-display">Set up Course-manager</h1>
        <Button variant="ghost" onClick={skip} disabled={pending}>Skip setup</Button>
      </div>
      <div className="mt-4 md:grid md:grid-cols-[12rem_1fr] md:gap-8">
        <ol aria-label="Setup steps" className="hidden md:block">
          {SETUP_STEPS.map((s, i) => (
            <li key={s} aria-current={i + 1 === step ? "step" : undefined}>
              <Link href={`/setup?step=${i + 1}`} className={`flex min-h-10 items-center gap-2 rounded-md px-3 text-sm hover:bg-muted ${i + 1 === step ? "bg-primary-subtle font-semibold text-primary" : "text-muted-foreground"}`}>
                <span aria-hidden="true">{i + 1}.</span>
                {s}
              </Link>
            </li>
          ))}
        </ol>
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground md:hidden">Step {step} of 5</p>
          <h2 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">
            <span className="sr-only md:not-sr-only">Step {step} of 5: </span>
            {label}
          </h2>
          {step > 1 && semesterName && (
            <p className="mt-1 text-sm">
              Adding to: <span className="font-medium">{semesterName}</span>{" "}
              <Link href="/setup?step=1" className="inline-flex min-h-11 items-center font-medium text-primary underline md:min-h-10">Change</Link>
            </p>
          )}
          <div className="mt-4 space-y-6">{children}</div>
          <div className="mt-6 flex justify-between gap-2">
            {step > 1 ? (
              <Button variant="outline" className="min-h-11" onClick={() => router.push(`/setup?step=${step - 1}`)}>
                <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
                Back
              </Button>
            ) : (
              <span />
            )}
            <Button className="min-h-11" onClick={next} disabled={pending}>
              {step === 5 ? "Finish" : empty ? "Skip for now" : "Next"}
              {step < 5 && <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
