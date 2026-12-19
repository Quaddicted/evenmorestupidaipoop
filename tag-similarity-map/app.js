"use strict";

(() => {
  const DATA_URL = "data/packages.json";
  const CATEGORY_COLORS = {
    theme: "#e0a640",
    type: "#6fb3e0",
    map_size: "#8fd18f",
    game_mode: "#d18fbf",
    source: "#b0a0e0",
    game: "#e08f6f",
    nonspecific_tag: "#9aa1ad",
    other: "#777f8c",
  };

  const els = {
    loading: document.getElementById("loading"),
    error: document.getElementById("error"),
    stats: document.getElementById("stats"),
    search: document.getElementById("search"),
    datalist: document.getElementById("tag-datalist"),
    category: document.getElementById("category"),
    minCount: document.getElementById("min-count"),
    minCountOut: document.getElementById("min-count-out"),
    minCooc: document.getElementById("min-cooc"),
    minCoocOut: document.getElementById("min-cooc-out"),
    metric: document.getElementById("metric"),
    layout: document.getElementById("layout"),
    labels: document.getElementById("labels"),
    btnFit: document.getElementById("btn-fit"),
    btnReset: document.getElementById("btn-reset"),
    info: document.getElementById("info"),
    infoContent: document.getElementById("info-content"),
    infoClose: document.getElementById("info-close"),
  };

  let packages = [];
  let tags = new Map();      // full tag -> {category, label, count, pkgIdx:Set<number>}
  let cooc = new Map();      // key "a||b" (a<b) -> shared count
  let cy = null;
  let selectedNode = null;

  // ---------- data ----------

  function splitTag(fullTag) {
    const eq = fullTag.indexOf("=");
    if (eq === -1) return { category: "other", label: fullTag };
    return { category: fullTag.slice(0, eq), label: fullTag.slice(eq + 1) };
  }

  function buildIndex() {
    tags = new Map();
    packages.forEach((pkg, idx) => {
      for (const fullTag of pkg.tags) {
        let entry = tags.get(fullTag);
        if (!entry) {
          const { category, label } = splitTag(fullTag);
          entry = { category, label, count: 0, pkgIdx: new Set() };
          tags.set(fullTag, entry);
        }
        entry.count++;
        entry.pkgIdx.add(idx);
      }
    });

    cooc = new Map();
    for (const pkg of packages) {
      const list = pkg.tags;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i] < list[j] ? list[i] : list[j];
          const b = list[i] < list[j] ? list[j] : list[i];
          const key = a + "||" + b;
          cooc.set(key, (cooc.get(key) || 0) + 1);
        }
      }
    }
  }

  function weight(metric, shared, ca, cb) {
    if (metric === "cooc") return shared;
    if (metric === "cosine") return shared / Math.sqrt(ca * cb);
    return shared / (ca + cb - shared); // jaccard
  }

  // ---------- graph ----------

  function currentFilter() {
    return {
      category: els.category.value || "all",
      minCount: Number(els.minCount.value),
      minCooc: Number(els.minCooc.value),
    };
  }

  function visibleTags() {
    const { category, minCount } = currentFilter();
    return [...tags.entries()]
      .filter(([t, info]) => info.count >= minCount && (category === "all" || info.category === category))
      .map(([t]) => t);
  }

  function buildElements() {
    const { minCooc } = currentFilter();
    const metric = els.metric.value;
    const nodeSet = new Set(visibleTags());

    const nodes = [...nodeSet].map((t) => {
      const info = tags.get(t);
      return { data: { id: t, label: info.label, category: info.category, count: info.count } };
    });

    const edges = [];
    for (const [key, shared] of cooc) {
      const sep = key.indexOf("||");
      const a = key.slice(0, sep);
      const b = key.slice(sep + 2);
      if (!nodeSet.has(a) || !nodeSet.has(b) || shared < minCooc) continue;
      const w = weight(metric, shared, tags.get(a).count, tags.get(b).count);
      edges.push({ data: { id: key, source: a, target: b, weight: w, shared } });
    }
    return nodes.concat(edges);
  }

  function nodeCount(t) { return tags.get(t).count; }
  function edgeWeight(e) { return e.data("weight"); }

  function runLayout(animate = true) {
    const name = els.layout.value || "cose";
    cy.elements().layout({ name, animate, animationDuration: 600, padding: 30, nodeRepulsion: 8000 }).run();
  }

  function rebuild(relayout = true) {
    selectedNode = null;
    hideInfo();
    cy.elements().remove();
    cy.add(buildElements());
    updateStats();
    if (relayout) runLayout();
    else cy.fit(undefined, 40);
  }

  function updateStats() {
    const n = cy.nodes().length;
    const m = cy.edges().length;
    els.stats.textContent = `${n} tags · ${m} links · ${packages.length} packages`;
  }

  function refreshWeights() {
    const metric = els.metric.value;
    cy.edges().forEach((e) => {
      const w = weight(metric, e.data("shared"), nodeCount(e.source().id()), nodeCount(e.target().id()));
      e.data("weight", w);
    });
  }

  // ---------- info panel ----------

  function tagUrl(t) {
    return "https://quaddicted.com/reviews/?include=" + encodeURIComponent(t);
  }
  function pkgUrl(p) {
    return "https://quaddicted.com/db/v2/maps/" + p.id;
  }

  function topMaps(t, limit = 8) {
    const idx = tags.get(t).pkgIdx;
    return [...idx]
      .map((i) => packages[i])
      .filter((p) => p.rating != null)
      .sort((x, y) => (y.rating - x.rating) || (y.ratingsCount - x.ratingsCount))
      .slice(0, limit);
  }

  function showTagInfo(t) {
    const info = tags.get(t);
    const related = cy.edges(`[source = "${t}"], [target = "${t}"]`)
      .map((e) => {
        const other = e.source().id() === t ? e.target() : e.source();
        return { tag: other.id(), label: other.data("label"), weight: e.data("weight"), shared: e.data("shared") };
      })
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 10);

    const rows = related.map((r) =>
      `<tr><td><a href="#" data-tag="${r.tag}">${r.label}</a></td><td class="num">${r.shared}</td></tr>`
    ).join("");

    const maps = topMaps(t).map((p) =>
      `<li><a href="${pkgUrl(p)}" target="_blank" rel="noopener">${escapeHtml(p.title)}</a> <span class="muted">(${p.rating.toFixed(1)})</span></li>`
    ).join("");

    els.infoContent.innerHTML = `
      <h3>${escapeHtml(info.label)}</h3>
      <div class="tag-category">${escapeHtml(t)}</div>
      <span class="badge">${info.count} packages</span>
      <span class="badge">${cy.getElementById(t).connectedEdges().length} links shown</span>
      <h4>Most similar tags</h4>
      ${rows ? `<table><tr><th>Tag</th><th>Shared</th></tr>${rows}</table>` : '<p class="muted">No visible links — lower the filters.</p>'}
      ${maps ? `<h4>Top rated packages</h4><ul>${maps}</ul>` : ""}
      <a class="qlink" href="${tagUrl(t)}" target="_blank" rel="noopener">Browse on Quaddicted →</a>
    `;
    els.info.classList.remove("hidden");
  }

  function showEdgeInfo(e) {
    const a = e.source().data("label");
    const b = e.target().data("label");
    els.infoContent.innerHTML = `
      <h3>${escapeHtml(a)} ↔ ${escapeHtml(b)}</h3>
      <span class="badge">${e.data("shared")} shared packages</span>
      <span class="badge">similarity ${e.data("weight").toFixed(3)}</span>
      <h4>Filter by both</h4>
      <a class="qlink" href="${tagUrl(e.source().id())}&exclude=&include=${encodeURIComponent(e.target().id())}" target="_blank" rel="noopener">Packages with both tags on Quaddicted →</a>
    `;
    els.info.classList.remove("hidden");
  }

  function hideInfo() {
    els.info.classList.add("hidden");
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function selectNode(node) {
    selectedNode = node;
    cy.elements().removeClass("dimmed highlighted");
    const connected = node.closedNeighborhood();
    cy.elements().not(connected.union(node)).addClass("dimmed");
    connected.addClass("highlighted");
    node.addClass("selected");
    cy.center(node);
    showTagInfo(node.id());
  }

  function clearSelection() {
    selectedNode = null;
    cy.elements().removeClass("dimmed highlighted selected");
    hideInfo();
  }

  // ---------- init ----------

  function initControls() {
    const categories = ["all", ...[...new Set([...tags.values()].map((i) => i.category))].sort()];
    els.category.innerHTML = categories
      .map((c) => `<option value="${c}">${c === "all" ? "All categories" : c}</option>`)
      .join("");

    const sortedTags = [...tags.keys()].sort((a, b) => tags.get(a).count - tags.get(b).count);
    els.datalist.innerHTML = sortedTags
      .map((t) => `<option value="${t}">`)
      .join("");

    els.minCount.max = Math.max(10, tags.get(sortedTags[sortedTags.length - 1]).count);
    els.minCountOut.value = els.minCount.value;
    els.minCoocOut.value = els.minCooc.value;

    const debounced = (fn, ms) => {
      let h;
      return () => {
        clearTimeout(h);
        h = setTimeout(fn, ms);
      };
    };

    const onFilterChange = debounced(() => rebuild(true), 350);
    els.category.addEventListener("change", () => rebuild(true));
    els.minCount.addEventListener("input", () => {
      els.minCountOut.value = els.minCount.value;
      onFilterChange();
    });
    els.minCooc.addEventListener("input", () => {
      els.minCoocOut.value = els.minCooc.value;
      onFilterChange();
    });
    els.metric.addEventListener("change", () => {
      refreshWeights();
      if (selectedNode) showTagInfo(selectedNode.id());
    });
    els.layout.addEventListener("change", () => runLayout());
    els.labels.addEventListener("change", () => {
      cy.nodes().data("_labelToggle", els.labels.checked ? 1 : 0);
    });

    els.btnFit.addEventListener("click", () => cy.fit(undefined, 40));
    els.btnReset.addEventListener("click", () => {
      els.category.value = "all";
      els.minCount.value = 5;
      els.minCooc.value = 3;
      els.metric.value = "jaccard";
      els.minCountOut.value = els.minCount.value;
      els.minCoocOut.value = els.minCooc.value;
      els.search.value = "";
      clearSelection();
      rebuild(true);
    });
    els.infoClose.addEventListener("click", clearSelection);

    els.search.addEventListener("change", () => {
      const q = els.search.value.trim();
      const node = q && cy.getElementById(q).nonempty() ? cy.getElementById(q) : null;
      if (node) {
        if (node.visible()) selectNode(node);
        else {
          els.category.value = tags.get(q).category;
          els.minCount.value = "1";
          els.minCountOut.value = "1";
          rebuild(false);
          selectNode(cy.getElementById(q));
        }
      } else if (q) {
        els.search.setCustomValidity("Unknown tag");
        els.search.reportValidity();
        setTimeout(() => els.search.setCustomValidity(""), 1500);
      }
    });
  }

  function initCy() {
    cy = cytoscape({
      container: document.getElementById("cy"),
      wheelSensitivity: 0.2,
      style: [
        { selector: "node", style: {
          "background-color": (n) => CATEGORY_COLORS[n.data("category")] || CATEGORY_COLORS.other,
          "label": "data(label)",
          "width": (n) => 10 + 28 * Math.sqrt(n.data("count") / 1926) * 3,
          "height": (n) => 10 + 28 * Math.sqrt(n.data("count") / 1926) * 3,
          "font-size": 9,
          "color": "#cfd3da",
          "text-valign": "bottom",
          "text-margin-y": 4,
          "text-wrap": "ellipsis",
          "text-max-width": 80,
          "text-opacity": (n) => (els.labels.checked || n.data("count") >= 20) ? 1 : 0,
        }},
        { selector: "edge", style: {
          "width": (e) => Math.min(6, 0.5 + 4 * e.data("weight")),
          "line-color": "#5a6270",
          "opacity": 0.5,
          "curve-style": "haystack",
        }},
        { selector: "node.highlighted", style: { "border-color": "#fff", "border-width": 2 } },
        { selector: "edge.highlighted", style: { "line-color": "#e0a640", "opacity": 0.9, "width": (e) => Math.min(8, 1.5 + 5 * e.data("weight")) } },
        { selector: ".dimmed", style: { opacity: 0.12 } },
        { selector: "node.selected", style: { "border-color": "#e0a640", "border-width": 3, "font-size": 12, "text-opacity": 1 } },
      ],
    });

    cy.on("tap", "node", (e) => {
      e.stopPropagation();
      selectNode(e.target);
    });
    cy.on("tap", "edge", (e) => {
      e.stopPropagation();
      clearSelection();
      cy.elements().removeClass("dimmed");
      cy.edges().not(e.target).addClass("dimmed");
      showEdgeInfo(e.target);
    });
    cy.on("tap", (e) => {
      if (e.target === cy) clearSelection();
    });
  }

  async function init() {
    try {
      const res = await fetch(DATA_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      packages = await res.json();
      if (!Array.isArray(packages) || !packages.length) throw new Error("no package data found");
    } catch (err) {
      els.loading.classList.add("hidden");
      els.error.querySelector("p").textContent =
        `Could not load ${DATA_URL}: ${err.message}. Run scripts/scrape.py to regenerate the data, then serve the folder over HTTP.`;
      els.error.classList.remove("hidden");
      return;
    }

    buildIndex();
    initControls();
    initCy();
    cy.add(buildElements());
    updateStats();
    runLayout(false);
    els.loading.classList.add("hidden");
    window.tagmap = { get cy() { return cy; }, tags, packages };
  }

  document.addEventListener("DOMContentLoaded", init);
})();
