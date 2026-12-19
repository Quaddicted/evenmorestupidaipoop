import cytoscapePkg from "cytoscape";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const realCytoscape = cytoscapePkg;
globalThis.cytoscape = (opts) => realCytoscape({ ...opts, container: undefined, headless: true });

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const assert = (cond, msg) => {
  if (cond) console.log("ok:", msg);
  else { console.error("FAIL:", msg); failures++; }
};

{
  const html = readFileSync(join(root, "index.html"), "utf8");
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert(dupes.length === 0, `no duplicate ids in index.html (${ids.length} ids)`);
  assert(!ids.includes(""), "no empty ids");
}

const listeners = {};
const makeEl = (value = "") => ({
  addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
  classList: { add() {}, remove() {}, contains: () => false },
  setCustomValidity() {}, reportValidity() {},
  value, innerHTML: "", textContent: "", checked: true, max: 100,
  querySelector: () => ({ textContent: "" }),
});
const els = Object.fromEntries([
  "loading", "error", "stats", "search", "tag-datalist", "category",
  "min-count", "min-count-out", "min-cooc", "min-cooc-out",
  "metric", "layout", "labels", "btn-fit", "btn-reset",
  "info", "info-content", "info-close",
].map((id) => [id, makeEl(id === "min-count" ? "5" : id === "min-cooc" ? "3" : id === "metric" ? "jaccard" : id === "layout" ? "cose" : "")]));

globalThis.window = globalThis;
globalThis.document = { getElementById: (id) => els[id] || makeEl(), addEventListener() {} };
const data = JSON.parse(readFileSync(join(root, "data", "packages.json"), "utf8"));
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => data });

const src = readFileSync(join(root, "app.js"), "utf8")
  .replace('document.addEventListener("DOMContentLoaded", init);', "globalThis.__init = init;");
(0, eval)(src);

await globalThis.__init();
await new Promise((r) => setTimeout(r, 300));

const cy = window.tagmap.cy;
assert(cy.nodes().length > 100, `graph has nodes (${cy.nodes().length})`);
assert(cy.edges().length > 100, `graph has edges (${cy.edges().length})`);
assert(els.stats.textContent === `${cy.nodes().length} tags · ${cy.edges().length} links · ${data.length} packages`, "stats text matches graph");
assert(els["tag-datalist"].innerHTML.includes("<option"), "datalist options populated");
assert(els.category.innerHTML.includes("theme"), "categories populated");

const med = cy.getElementById("theme=medieval");
assert(med.nonempty(), "theme=medieval node exists");
med.emit("tap", { stopPropagation() {} });
assert(els["info-content"].innerHTML.includes("medieval"), "info panel shows selected tag");
assert(els["info-content"].innerHTML.includes("Most similar tags"), "info panel shows similar tags");
assert(els["info-content"].innerHTML.includes("quaddicted.com"), "info panel links to Quaddicted");

cy.edges()[0].emit("tap", { stopPropagation() {} });
assert(els["info-content"].innerHTML.includes("shared packages"), "edge tap shows edge info");

cy.emit("tap", { target: cy });
const w0 = cy.edges()[0].data("weight");
els.metric.value = "cooc";
(listeners.change || []).forEach((fn) => fn());
assert(cy.edges()[0].data("weight") !== w0, "metric switch updates weights");

process.exit(failures ? 1 : 0);
