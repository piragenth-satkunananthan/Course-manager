// A stand-in for Resend's send endpoint during end-to-end runs (design file 73): keeps the emails in memory so a
// test can read them (GET /emails). EMAIL_API_BASE_URL points the app here. It also answers NVIDIA NIM's chat
// endpoint for "Test AI now" (#80): NIM_BASE_URL points here too.
import { createServer } from "node:http";

/** The tool this made-up AI calls for a message. */
const ask = (said: string) => {
  const add = /^add (\S+) (.+) due (\S+)$/.exec(said), del = /^(?:delete (.+)|(CH\d+ .+))$/.exec(said);
  if (add) return { name: "add_assignment", arguments: JSON.stringify({ course: add[1], title: add[2], dueDate: add[3] }) };
  if (del) return { name: "delete_deadline", arguments: JSON.stringify({ kind: "assignment", title: del[1] ?? del[2] }) };
  const steps = /^Break the (\S+) Assignment "(.+)", due (\S+), into steps\.$/.exec(said); // the Suggest button (#266)
  if (steps) return { name: "add_steps", arguments: JSON.stringify({ course: steps[1], title: steps[2], steps: [{ text: "Read the task", date: steps[3] }, { text: "Make a plan" }, { text: "Write it" }] }) };
  const again = /^read (.+) again$/.exec(said);
  if (again) return { name: "read_again", arguments: JSON.stringify({ what: "message", words: again[1] }) };
  const explain = /^explain (.+)$/.exec(said);
  if (explain) return { name: "lecture_files", arguments: JSON.stringify({ words: explain[1] }) };
  return { name: "deadlines", arguments: "{}" };
};

const emails: unknown[] = [];
createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") return void res.end("ok");
  if (req.method === "GET" && req.url === "/emails") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(emails));
  // NIM's model list (#81): a key containing "bad" is refused.
  if (req.method === "GET" && req.url === "/models") {
    if (String(req.headers.authorization).includes("bad")) return void res.writeHead(401).end("{}");
    return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "nvidia/e2e-model" }, { id: "nvidia/e2e-other" }] }));
  }
  if (req.method === "POST" && req.url === "/chat/completions") {
    let chat = "";
    return void req.on("data", (c) => (chat += c)).on("end", () => {
      const { messages, tools } = JSON.parse(chat) as { messages: { role: string; content: string }[]; tools?: unknown };
      const last = messages.at(-1)!;
      // The Assistant (#144), which sends tools: "busy" is refused; "add essay", "delete essay", "read essay again" and a
      // choice's button call that change (#145, #147); anything else looks at the Deadlines, then names the first.
      if (tools && last.content === "busy") return void res.writeHead(429).end("{}");
      const message = !tools
        ? { content: "OK" }
        : last.role === "tool"
          ? /^\{"found":/.test(last.content) ? { content: ((f) => `${f.text} (${f.source}).`)((JSON.parse(last.content) as { found: { source: string; text: string }[] }).found[0]!) }
          : /"(done|waiting|notDone)"/.test(last.content) ? { content: "See below." } : { content: ((a) => (a ? `${a.title} is due ${a.due}.` : "Nothing is due."))((JSON.parse(last.content) as { assignments: { rows: { title: string; due: string }[] } }).assignments.rows[0]) }
          : { content: null, tool_calls: [{ id: "call00001", type: "function", function: ask(last.content) }] };
      setTimeout(() => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 1, completion_tokens: 1 } })), last.role === "tool" ? 1500 : 0); // long enough for a test to see what it is doing
    });
  }
  if (req.method !== "POST" || req.url !== "/emails") return void res.writeHead(404).end();
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    try {
      emails.push(JSON.parse(body));
    } catch {
      return void res.writeHead(422, { "content-type": "application/json" }).end('{"message":"invalid JSON"}');
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: `e2e-${emails.length}` }));
  });
}).listen(Number(process.argv[2] ?? 3101), "127.0.0.1");
