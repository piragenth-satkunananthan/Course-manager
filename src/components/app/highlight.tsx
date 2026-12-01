// Wraps the searched words in <mark> as React text, never as HTML (#56).
export function Highlight({ text, words }: { text: string; words: string[] }) {
  const ws = words.filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!ws.length) return <>{text}</>;
  const re = new RegExp(`(${ws.join("|")})`, "gi");
  return <>{text.split(re).map((part, i) => (i % 2 ? <mark key={i} className="rounded-sm bg-warning-subtle text-foreground">{part}</mark> : part))}</>;
}
