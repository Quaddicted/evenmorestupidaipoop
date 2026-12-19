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
  value, innerHTML: "", textContent: "", checked: true, max: 1926, dataset: {},
  querySelector: () => ({ textContent: "" }),
  closest: () => null,
});
const defaultValues = {
  "max-nodes": "300", "min-shared": "4",
  metric: "jaccard", layout: "cose",
};
const els = Object.fromEntries([
  "loading", "error", "stats", "search", "pkg-datalist", "category",
  "max-nodes", "max-nodes-out", "min-shared", "min-shared-out",
  "metric", "layout", "btn-fit", "btn-reset",
  "info", "info-content", "info-close",
].map((id) => [id, makeEl(defaultValues[id] || "")]));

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
assert(cy.nodes().length === 300, `graph shows top 300 packages (${cy.nodes().length})`);
assert(cy.edges().length > 100, `graph has edges (${cy.edges().length})`);
assert(els.stats.textContent.includes("1926 total"), "stats mention total packages");
assert(els["pkg-datalist"].innerHTML.includes("<option"), "package datalist populated");
assert(els.category.innerHTML.includes("theme"), "categories populated");

const topPkg = [...data].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || b.ratingsCount - a.ratingsCount)[0];
const topIdx = data.findIndex((p) => p.title === topPkg.title);
const node = cy.getElementById(String(topIdx));
assert(node.nonempty() && node.data("label") === topPkg.title, "top-rated package is in the graph");

node.emit("tap", { stopPropagation() {} });
assert(els["info-content"].innerHTML.includes(topPkg.title), "info panel shows selected package");
assert(els["info-content"].innerHTML.includes("Most similar packages"), "info panel shows similar packages");
assert(els["info-content"].innerHTML.includes("quaddicted.com"), "info panel links to Quaddicted");

const edge = cy.edges()[0];
edge.emit("tap", { stopPropagation() {} });
assert(els["info-content"].innerHTML.includes("shared tags"), "edge tap shows edge info");

cy.emit("tap", { target: cy });
const w0 = cy.edges()[0].data("weight");
els.metric.value = "shared";
(listeners.change || []).forEach((fn) => fn());
assert(cy.edges()[0].data("weight") !== w0, "metric switch updates weights");

els.category.value = "theme";
(listeners.change || []).forEach((fn) => fn());
await new Promise((r) => setTimeout(r, 800));
assert(els.stats.textContent.includes("links"), `theme-only rebuild ok (${els.stats.textContent})`);

process.exit(failures ? 1 : 0);
