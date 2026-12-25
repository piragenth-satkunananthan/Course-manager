// The made-up Notes of the test. Together they hold every block, style and nesting the website's editor can make.
type J = Record<string, unknown>;
const t = (text: string, ...marks: (string | J)[]): J => ({ type: "text", text, ...(marks.length ? { marks: marks.map((m) => (typeof m === "string" ? { type: m } : m)) } : {}) });
const link = (href: string): J => ({ type: "link", attrs: { href } });
const br = (...marks: string[]): J => ({ type: "hardBreak", ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
const n = (type: string, ...content: J[]): J => ({ type, ...(content.length ? { content } : {}) });
const p = (...c: J[]) => n("paragraph", ...c);
const h = (level: number, ...content: J[]): J => ({ type: "heading", attrs: { level }, ...(content.length ? { content } : {}) });
const code = (language: string | null, text: string): J => ({ type: "codeBlock", attrs: { language }, ...(text ? { content: [t(text)] } : {}) });
const [ul, ol, li, quote] = ["bulletList", "orderedList", "listItem", "blockquote"].map((type) => (...c: J[]) => n(type, ...c)) as ((...c: J[]) => J)[];
const hr = n("horizontalRule");
const doc = (...c: J[]) => n("doc", ...c);

const styles = doc(
  p(t("Plain, "), t("bold", "bold"), t(", "), t("italic", "italic"), t(", "), t("struck", "strike"), t(", "), t("underlined", "underline"), t(" and "), t("code()", "code"), t(".")),
  p(t("bold first", "bold"), t("bold and italic", "bold", "italic"), t("four at once", "bold", "italic", "strike", "underline"), t("italic last", "italic")),
  p(t("See "), t("the made-up page", link("https://example.com/a?b=1&c=2#d")), t(" or "), t("bold link", link("http://example.com/"), "bold"), t("rest of it", link("http://example.com/")), t(" or write to "), t("a tutor", link("mailto:tutor@example.com"))),
  p(t("one link", link("https://example.com/1")), t("next link", link("https://example.com/2"))),
  p(t("Line one"), br(), t("line two"), br("bold"), t("bold line three", "bold"), br()),
  p(br()),
  p(t("Ünïcödé 👩‍🔬 "), t("👍🏽", "bold"), t(" தமிழ் සිංහල עברית e\u0301  two spaces\u00a0hard space ")),
);
const blocks = doc(
  h(2, t("Week 1: "), t("graphs", "italic")),
  p(),
  h(3, t("A smaller heading")),
  h(3),
  h(2, t("Read "), t("this", link("https://example.com/h"))),
  code("sql", "select *\n\n  from t -- two spaces\n\twhere a < 1;\n"),
  p(t("After code")),
  code(null, "no language"),
  code("kotlin", ""),
  hr,
  p(t("Between two lines")),
  hr,
  hr,
  quote(p(t("Quoted")), h(3, t("Heading in a quote")), quote(p(t("Quoted twice"))), code(null, "quoted code"), hr, p()),
  p(t("Last")),
);
const lists = doc(
  p(t("Before")),
  ul(li(p(t("one"))), li(p(t("two "), t("bold", "bold")), ul(li(p(t("two one")), ol(li(p(t("two one a"))), li(p(t("two one b")), ul(li(p(t("deep "), t("link", link("https://example.com/deep")))), li(p()))))), li(p(t("two two"))))), li(p(t("three")))),
  p(t("Between")),
  ol(li(p(t("first")), p(t("second paragraph of first"))), li(p()), li(p(t("third")), ul(li(p(t("bullet in a number")))), p(t("after the inner list")))),
  ul(li(p(t("everything:")), h(2, t("a heading")), code("js", "if (a) {\n  b();\n}"), quote(p(t("a quote")), ul(li(p(t("a list in the quote"))), li(p(t("its second")))), ol(li(p())), p(t("quote end"))), hr, ol(li(p(t("n1"))), li(p(t("n2")))), ul(li(p(t("b1")))))),
  quote(ul(li(p(t("list in a quote")), ol(li(p(t("and in that")))))), p(t("end of quote"))),
  ul(li(p(t("item"))), li(p(), ul(li(p(t("under an empty item")))))),
  p(t("After")),
);
let deep: J = quote(p(t("as deep as a Note may be"))); // 20 levels
for (let i = 0; i < 8; i++) deep = ul(li(p(t(`level ${8 - i}`)), deep));
export const notes: Record<string, J> = { empty: doc(p()), styles, blocks, lists, deepest: doc(deep, p()) };

// Allowed by the server but never made by the editor: its own JSON would come back tidied. The phone must not touch it either.
export const untidy: Record<string, J> = {
  untidy: doc(
    { type: "paragraph", content: [] },
    { type: "paragraph", attrs: {}, content: [t("split "), t("in two"), { type: "text", text: "no styles", marks: [] }] },
    { content: [{ marks: [{ type: "italic" }, { type: "bold" }], text: "keys and styles in another order", type: "text" }], type: "paragraph" },
    { type: "codeBlock", content: [t("no language setting")] },
    p(t("last")),
  ),
  // These have a shape the editor would never make. The phone opens them read-only
  "item outside a list": doc(li(p(t("lost")), p()), p(t("last"))),
  "loose text in an item": doc(ul(li(t("loose"))), li(t("a block in the wrong place")), p()),
  "paragraph in a paragraph": doc(p(p(t("inner"))), p(t("last"))),
  "loose text in a quote": doc(quote(t("loose")), p(t("last"))),
  "item starting with a list": doc(ul(li(ul(li(p(t("inner"))))))),
  "empty list": doc(ul(), quote(), p(t("last"))),
  "text in a list": doc(ol(p(t("no item"))), p()),
};
