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
    datalist: document.getElementById("pkg-datalist"),
    category: document.getElementById("category"),
    maxNodes: document.getElementById("max-nodes"),
    maxNodesOut: document.getElementById("max-nodes-out"),
    minShared: document.getElementById("min-shared"),
    minSharedOut: document.getElementById("min-shared-out"),
    metric: document.getElementById("metric"),
    layout: document.getElementById("layout"),
    btnFit: document.getElementById("btn-fit"),
    btnReset: document.getElementById("btn-reset"),
    info: document.getElementById("info"),
    infoContent: document.getElementById("info-content"),
    infoClose: document.getElementById("info-close"),
  };

  let packages = [];
  let tags = new Map();        // full tag -> { category, label, count, pkgIdx: [] }
  let matrixCache = new Map(); // category key -> Uint16Array of pair counts
  let cy = null;
  let selectedNode = null;
  let sharedMatrix = null;

  // ---------- data ----------

  function splitTag(fullTag) {
    const eq = fullTag.indexOf("=");
    if (eq === -1) return { category: "other", label: fullTag };
    return { category: fullTag.slice(0, eq), label: fullTag.slice(eq + 1) };
  }

  function buildIndex() {
    tags = new Map();
    packages.forEach((pkg, idx) => {
      pkg.idx = idx;
      for (const fullTag of pkg.tags) {
        let entry = tags.get(fullTag);
        if (!entry) {
          const { category, label } = splitTag(fullTag);
          entry = { category, label, count: 0, pkgIdx: [] };
          tags.set(fullTag, entry);
        }
        entry.count++;
        entry.pkgIdx.push(idx);
      }
    });
  }

  function computeSharedMatrix(category) {
    const n = packages.length;
    const matrix = new Uint16Array(n * n);
    for (const [fullTag, entry] of tags) {
      if (category !== "all" && entry.category !== category) continue;
      const list = entry.pkgIdx;
      for (let a = 0; a < list.length; a++) {
        const i = list[a];
        for (let b = a + 1; b < list.length; b++) {
          const j = list[b];
          matrix[Math.min(i, j) * n + Math.max(i, j)]++;
        }
      }
    }
    matrixCache.set(category, matrix);
    return matrix;
  }

  function sharedTagsOf(i, j) {
    const set = new Set(packages[i].tags);
    return packages[j].tags.filter((t) => set.has(t));
  }

  function weight(metric, shared, sizeA, sizeB) {
    if (metric === "shared") return shared;
    if (metric === "cosine") return shared / Math.sqrt(sizeA * sizeB);
    return shared / (sizeA + sizeB - shared); // jaccard
  }

  function primaryCategory(pkg) {
    const first = pkg.tags.find((t) => tags.get(t).category !== "game" && tags.get(t).category !== "source");
    return first ? tags.get(first).category : (pkg.tags[0] ? tags.get(pkg.tags[0]).category : "other");
  }

  // ---------- graph ----------

  function rankOrder() {
    return packages
      .map((p) => p.idx)
      .sort((a, b) =>
        (packages[b].rating ?? -1) - (packages[a].rating ?? -1) ||
        (packages[b].ratingsCount || 0) - (packages[a].ratingsCount || 0) ||
        a - b);
  }

  function currentFilter() {
    return {
      category: els.category.value || "all",
      maxNodes: Number(els.maxNodes.value) || packages.length,
      minShared: Number(els.minShared.value),
    };
  }

  function buildElements() {
    const { category, maxNodes, minShared } = currentFilter();
    const metric = els.metric.value;

    const nodeIds = rankOrder().slice(0, maxNodes);
    const nodeSet = new Set(nodeIds);
    const n = packages.length;

    const nodes = nodeIds.map((i) => {
      const p = packages[i];
      return { data: { id: String(i), label: p.title, category: primaryCategory(p), rating: p.rating ?? 0, ratingCount: p.ratingsCount || 0 } };
    });

    const MAX_EDGES = 250000;
    const edges = [];
    for (const i of nodeIds) {
      for (let j = i + 1; j < n; j++) {
        if (!nodeSet.has(j)) continue;
        const shared = sharedMatrix[i * n + j];
        if (shared < minShared) continue;
        if (edges.length >= MAX_EDGES) {
          edges.capped = true;
          break;
        }
        const w = weight(metric, shared, packages[i].tags.length, packages[j].tags.length);
        edges.push({ data: { id: `${i}|${j}`, source: String(i), target: String(j), weight: w, shared, pairA: i, pairB: j } });
      }
      if (edges.capped) break;
    }
    return nodes.concat(edges);
  }

  function runLayout(animate = true) {
    const name = els.layout.value || "cose";
    cy.elements().layout({ name, animate, animationDuration: 600, padding: 30, nodeRepulsion: 8000 }).run();
  }

  function rebuild(relayout = true) {
    selectedNode = null;
    hideInfo();
    const { category } = currentFilter();
    sharedMatrix = matrixCache.get(category);
    if (!sharedMatrix) sharedMatrix = computeSharedMatrix(category);
    cy.elements().remove();
    cy.add(buildElements());
    updateStats();
    if (relayout) runLayout();
    else cy.fit(undefined, 40);
  }

  function updateStats() {
    els.stats.textContent = `${cy.nodes().length} packages · ${cy.edges().length} links · ${packages.length} total` +
      (cy.edges().length >= 250000 ? " · link limit reached" : "");
  }

  function refreshWeights() {
    const metric = els.metric.value;
    cy.edges().forEach((e) => {
      const w = weight(metric, e.data("shared"),
        packages[e.data("pairA")].tags.length, packages[e.data("pairB")].tags.length);
      e.data("weight", w);
    });
  }

  // ---------- info panel ----------

  function pkgUrl(p) {
    return "https://quaddicted.com/db/v2/maps/" + p.id;
  }

  function showPkgInfo(i) {
    const p = packages[i];
    const node = cy.getElementById(String(i));
    const related = node.nonempty() && node.connectedEdges().length
      ? node.connectedEdges().map((e) => {
          const other = e.source().id() === String(i) ? e.target().id() : e.source().id();
          return { idx: Number(other), weight: e.data("weight"), shared: e.data("shared") };
        }).sort((a, b) => b.weight - a.weight).slice(0, 10)
      : [];

    const rows = related.map((r) => {
      const rp = packages[r.idx];
      return `<tr><td><a href="#" data-pkg="${r.idx}">${escapeHtml(rp.title)}</a></td><td class="num">${r.shared}</td></tr>`;
    }).join("");

    const tagBadges = p.tags.map((t) => `<span class="badge">${escapeHtml(tags.get(t).label)}</span>`).join("");

    els.infoContent.innerHTML = `
      <h3>${escapeHtml(p.title)}</h3>
      <div class="tag-category">by ${escapeHtml(p.author)}</div>
      ${p.rating != null ? `<span class="badge">★ ${p.rating.toFixed(1)}</span>` : ""}
      ${p.ratingsCount ? `<span class="badge">${p.ratingsCount} ratings</span>` : ""}
      <span class="badge">${p.tags.length} tags</span>
      ${node.nonempty() ? `<span class="badge">${node.connectedEdges().length} links shown</span>` : '<span class="badge muted">not in current view</span>'}
      <h4>Tags</h4>
      <div>${tagBadges}</div>
      <h4>Most similar packages</h4>
      ${rows ? `<table><tr><th>Package</th><th>Shared tags</th></tr>${rows}</table>` : '<p class="muted">No visible links — lower the filters.</p>'}
      <a class="qlink" href="${pkgUrl(p)}" target="_blank" rel="noopener">View on Quaddicted →</a>
    `;
    els.info.classList.remove("hidden");
  }

  function showEdgeInfo(e) {
    const a = packages[e.data("pairA")];
    const b = packages[e.data("pairB")];
    const shared = sharedTagsOf(e.data("pairA"), e.data("pairB"));
    const badges = shared.map((t) => `<span class="badge">${escapeHtml(tags.get(t).label)}</span>`).join(" ");
    els.infoContent.innerHTML = `
      <h3>${escapeHtml(a.title)} ↔ ${escapeHtml(b.title)}</h3>
      <span class="badge">${e.data("shared")} shared tags</span>
      <span class="badge">similarity ${e.data("weight").toFixed(3)}</span>
      <h4>Shared tags</h4>
      <div>${badges}</div>
      <div style="margin-top:10px">
        <a class="qlink" href="${pkgUrl(a)}" target="_blank" rel="noopener">${escapeHtml(a.title)} on Quaddicted →</a><br>
        <a class="qlink" href="${pkgUrl(b)}" target="_blank" rel="noopener">${escapeHtml(b.title)} on Quaddicted →</a>
      </div>
    `;
    els.info.classList.remove("hidden");
  }

  function hideInfo() {
    els.info.classList.add("hidden");
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function selectNode(node) {
    selectedNode = node;
    cy.elements().removeClass("dimmed highlighted");
    const connected = node.closedNeighborhood();
    cy.elements().not(connected.union(node)).addClass("dimmed");
    connected.addClass("highlighted");
    node.addClass("selected");
    cy.center(node);
    showPkgInfo(Number(node.id()));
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
      .map((c) => `<option value="${c}">${c === "all" ? "All tag categories" : `Only ${c} tags`}</option>`)
      .join("");

    const byRating = rankOrder();
    els.datalist.innerHTML = byRating.map((i) => {
      const p = packages[i];
      return `<option value="${escapeHtml(p.title)}">`;
    }).join("");

    els.maxNodes.max = packages.length;
    els.maxNodesOut.value = els.maxNodes.value;
    els.minSharedOut.value = els.minShared.value;

    const debounced = (fn, ms) => {
      let h;
      return () => {
        clearTimeout(h);
        h = setTimeout(fn, ms);
      };
    };

    const onFilterChange = debounced(() => rebuild(true), 350);
    els.category.addEventListener("change", () => rebuild(true));
    els.maxNodes.addEventListener("input", () => {
      els.maxNodesOut.value = els.maxNodes.value;
      onFilterChange();
    });
    els.minShared.addEventListener("input", () => {
      els.minSharedOut.value = els.minShared.value;
      onFilterChange();
    });
    els.metric.addEventListener("change", () => {
      refreshWeights();
      if (selectedNode) showPkgInfo(Number(selectedNode.id()));
    });
    els.layout.addEventListener("change", () => runLayout());

    els.btnFit.addEventListener("click", () => cy.fit(undefined, 40));
    els.btnReset.addEventListener("click", () => {
      els.category.value = "all";
      els.maxNodes.value = Math.min(300, packages.length);
      els.minShared.value = 4;
      els.metric.value = "jaccard";
      els.maxNodesOut.value = els.maxNodes.value;
      els.minSharedOut.value = els.minShared.value;
      els.search.value = "";
      clearSelection();
      rebuild(true);
    });
    els.infoClose.addEventListener("click", clearSelection);

    els.search.addEventListener("change", () => {
      const q = els.search.value.trim().toLowerCase();
      if (!q) return;
      const idx = packages.findIndex((p) => p.title.toLowerCase() === q);
      if (idx === -1) {
        els.search.setCustomValidity("Unknown package title");
        els.search.reportValidity();
        setTimeout(() => els.search.setCustomValidity(""), 1500);
        return;
      }
      if (cy.getElementById(String(idx)).nonempty()) {
        selectNode(cy.getElementById(String(idx)));
      } else {
        els.maxNodes.value = packages.length;
        els.maxNodesOut.value = packages.length;
        rebuild(false);
        selectNode(cy.getElementById(String(idx)));
      }
    });

    els.infoContent.addEventListener("click", (e) => {
      const link = e.target.closest("a[data-pkg]");
      if (!link) return;
      e.preventDefault();
      const idx = Number(link.dataset.pkg);
      const node = cy.getElementById(String(idx));
      if (node.nonempty()) selectNode(node);
      else showPkgInfo(idx);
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
          "width": (n) => 8 + 10 * n.data("rating"),
          "height": (n) => 8 + 10 * n.data("rating"),
          "font-size": 7,
          "color": "#cfd3da",
          "text-valign": "bottom",
          "text-margin-y": 4,
          "text-wrap": "ellipsis",
          "text-max-width": 90,
          "text-opacity": (n) => (n.data("ratingCount") > 0 || n.selected()) ? 1 : 0,
        }},
        { selector: "edge", style: {
          "width": (e) => Math.min(6, 0.5 + 4 * e.data("weight")),
          "line-color": "#5a6270",
          "opacity": 0.4,
          "curve-style": "haystack",
        }},
        { selector: "node.highlighted", style: { "border-color": "#fff", "border-width": 2, "text-opacity": 1 } },
        { selector: "edge.highlighted", style: { "line-color": "#e0a640", "opacity": 0.9, "width": (e) => Math.min(8, 1.5 + 5 * e.data("weight")) } },
        { selector: ".dimmed", style: { opacity: 0.12 } },
        { selector: "node.selected", style: { "border-color": "#e0a640", "border-width": 3, "font-size": 11, "text-opacity": 1 } },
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
    sharedMatrix = computeSharedMatrix("all");
    cy.add(buildElements());
    updateStats();
    runLayout(false);
    els.loading.classList.add("hidden");
    window.tagmap = { get cy() { return cy; }, packages, tags, computeSharedMatrix, sharedTagsOf };
  }

  document.addEventListener("DOMContentLoaded", init);
})();
