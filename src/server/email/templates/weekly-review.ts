import type { Review } from "@/server/domain/weekly-review";
import { esc, layout } from "./layout";

/** The weekly review (#269): the AI's sentences, when there are any, then the app's own lists. */
export function weeklyReviewEmail({ sentences, sections }: Review, dateLabel: string, appOrigin: string) {
  const subject = `Course-manager · Your week, ${dateLabel}`;
  const link = `${appOrigin}/`;
  return {
    subject,
    html: layout(
      subject,
      (sentences ? `<p style="margin:0 0 4px;line-height:1.5">${esc(sentences)}</p><p style="margin:0 0 16px;font-size:13px;color:#475569">Written by AI from the lists below.</p>` : "") +
        sections.map((s) => `<h2 style="font-size:16px;margin:16px 0 8px">${esc(s.title)}</h2><ul style="margin:0;padding-left:20px">${s.lines.map((l) => `<li style="margin:0 0 6px">${esc(l)}</li>`).join("")}</ul>`).join("") +
        `<p style="margin:16px 0 0"><a href="${esc(link)}" style="color:#0f766e">Open Course-manager</a></p>`,
    ),
    text: `${subject}\n\n${sentences ? `${sentences}\n(Written by AI from the lists below.)\n\n` : ""}${sections.map((s) => `${s.title}\n${s.lines.map((l) => `- ${l}`).join("\n")}\n`).join("\n")}\nOpen ${link}`,
  };
}
