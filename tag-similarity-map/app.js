"use strict";

(() => {
  const API_URL = "https://www.quaddicted.com/api/v1/";
  const BASE_QUERY = '+tags:"game=quake" +tags:"game_mode=singleplayer"';
  const PAGE_SIZE = 500;
  const FIELDS = "sha256,tags,description";
  const CANONICAL_BASE = "https://www.quaddicted.com/db/v2/maps/";
  const IMAGE_PROXY =
    "https://images.quaddicted.com/512x,jpeg/https://www.quaddicted.com/files/quaddicted-images/by-sha256";

  const IGNORED_TAG_KEYS = [
    "release_date", "startmap", "filename", "title", "link*", "zipbasedir",
    "commandline", "game", "game_mode", "source", "version", "provides",
    "exceeds_quake_limits", "author", "music",
  ];
  const ignoredExact = new Set(IGNORED_TAG_KEYS.filter((k) => !k.endsWith("*")));
  const ignoredPrefixes = IGNORED_TAG_KEYS.filter((k) => k.endsWith("*")).map((k) => k.slice(0, -1));

  const PALETTE = [
    "#e6194b", "#3cb44b", "#f58231", "#4363d8", "#911eb4",
    "#46f0f0", "#f032e6", "#bcf60c", "#fabebe", "#008080",
    "#9a6324", "#ffe119",
  ];

  const statusEl = document.getElementById("status");
  const errorEl = document.getElementById("error");
  const searchInput = document.getElementById("search-input");
  const thresholdInput = document.getElementById("threshold-input");
  const topkInput = document.getElementById("topk-input");
  const mintagInput = document.getElementById("mintag-input");
  const nodesizeInput = document.getElementById("nodesize-input");
  const hideIsolatedInput = document.getElementById("hide-isolated-input");
  const relayoutButton = document.getElementById("relayout-button");
  const reloadButton = document.getElementById("reload-button");
  const graphContainer = document.getElementById("graph-container");
  const tooltipEl = document.getElementById("tooltip");

  const escapeHtml = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[c]);

  const tagValue = (tags, key) =>
    (tags || []).filter((t) => t.startsWith(key + "=")).map((t) => t.slice(key.length + 1));

  const isIgnoredTag = (tag) => {
    const key = tag.split("=")[0];
    return ignoredExact.has(key) || ignoredPrefixes.some((p) => key.startsWith(p));
  };

  function themeColor(tags) {
    const theme = tagValue(tags, "theme")[0] || "none";
    let hash = 0;
    for (const ch of theme) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
    return PALETTE[Math.abs(hash) % PALETTE.length];
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  function clearError() {
    errorEl.textContent = "";
    errorEl.hidden = true;
  }

  async function fetchPage(start) {
    const url = `${API_URL}?q=${encodeURIComponent(BASE_QUERY)}&fl=${FIELDS}&rows=${PAGE_SIZE}&start=${start}`;
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`API returned HTTP ${response.status}`);
        const page = await response.json();
        if (!Array.isArray(page)) throw new Error("API returned unexpected data");
        return page;
      } catch (err) {
        lastError = err;
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
    throw lastError || new Error("fetch failed");
  }

  async function fetchAllPackages() {
    const packages = [];
    for (;;) {
      setStatus(`fetching packages… ${packages.length}`);
      const page = await fetchPage(packages.length);
      if (page.length === 0) break;
      packages.push(...page);
      if (page.length < PAGE_SIZE) break;
    }
    return packages;
  }

  function preparePackages(raw) {
    const seen = new Set();
    const prepared = [];
    for (const pkg of raw) {
      const id = pkg.sha256;
      const tags = Array.isArray(pkg.tags) ? pkg.tags : [];
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const contentTags = [...new Set(tags.filter((t) => !isIgnoredTag(t)))].sort();
      const title = tagValue(tags, "title")[0] || id;
      const filename = tagValue(tags, "filename")[0] || "";
      const canonical = tagValue(tags, "link_shelldb")[0] || id;
      prepared.push({
        id,
        contentTags,
        title,
        filename,
        authors: tagValue(tags, "author"),
        releaseDate: tagValue(tags, "release_date")[0] || "",
        description: typeof pkg.description === "string" ? pkg.description : "",
        theme: tagValue(tags, "theme")[0] || "",
        color: themeColor(tags),
        searchText: `${title} ${filename}`.toLowerCase(),
        canonicalUrl: `${CANONICAL_BASE}${canonical}`,
      });
    }
    return prepared;
  }

  // Mutual top-k Jaccard edges via an inverted tag index, so cost scales with
  // the number of co-occurring tag pairs rather than n^2.
  function buildEdges(packages, threshold, topK) {
    const tagIndex = new Map();
    packages.forEach((pkg, i) => {
      for (const tag of pkg.contentTags) {
        if (!tagIndex.has(tag)) tagIndex.set(tag, []);
        tagIndex.get(tag).push(i);
      }
    });

    const pairCounts = new Map();
    const key = (a, b) => a < b ? a + ":" + b : b + ":" + a;
    for (const indices of tagIndex.values()) {
      for (let x = 0; x < indices.length; x++) {
        for (let y = x + 1; y < indices.length; y++) {
          const k = key(indices[x], indices[y]);
          pairCounts.set(k, (pairCounts.get(k) || 0) + 1);
        }
      }
    }

    const sizes = packages.map((p) => p.contentTags.length);
    const topNeighbors = packages.map(() => []);
    for (const [k, shared] of pairCounts) {
      const [i, j] = k.split(":").map(Number);
      const union = sizes[i] + sizes[j] - shared;
      const sim = union > 0 ? shared / union : 0;
      if (sim >= threshold) {
        topNeighbors[i].push({ other: j, sim });
        topNeighbors[j].push({ other: i, sim });
      }
    }
    for (const list of topNeighbors) {
      list.sort((a, b) => b.sim - a.sim);
      list.length = Math.min(list.length, topK);
    }

    const edges = [];
    for (let i = 0; i < packages.length; i++) {
      for (const { other, sim } of topNeighbors[i]) {
        if (other < i) continue;
        const mutual = topNeighbors[other].some((n) => n.other === i);
        if (!mutual) continue;
        edges.push({ group: "edges", data: { id: i + "-" + other, source: i, target: other, sim } });
      }
    }
    return edges;
  }

  let cy = null;
  let allPackages = null;

  function nodeSize(pkg, degree, scale) {
    return Math.max(5, 6 + Math.log2(1 + degree) * 4) * scale;
  }

  function buildGraph() {
    const threshold = thresholdInput.valueAsNumber / 100;
    const topK = topkInput.valueAsNumber;
    const minTags = mintagInput.valueAsNumber;
    const scale = nodesizeInput.valueAsNumber / 100;

    const candidates = allPackages.filter((p) => p.contentTags.length >= minTags);
    const edges = buildEdges(candidates, threshold, topK);

    const degree = new Map();
    for (const e of edges) {
      degree.set(e.data.source, (degree.get(e.data.source) || 0) + 1);
      degree.set(e.data.target, (degree.get(e.data.target) || 0) + 1);
    }

    const hideIsolated = hideIsolatedInput.checked;
    const nodeSet = new Set();
    if (!hideIsolated) {
      candidates.forEach((_, i) => nodeSet.add(i));
    } else {
      for (const e of edges) {
        nodeSet.add(e.data.source);
        nodeSet.add(e.data.target);
      }
    }

    const nodes = [...nodeSet].map((i) => {
      const pkg = candidates[i];
      return {
        group: "nodes",
        data: {
          id: String(i),
          label: pkg.filename || pkg.title,
          color: pkg.color,
          size: nodeSize(pkg, degree.get(i) || 0, scale),
          pkg,
        },
      };
    });
    const keptEdges = edges.filter((e) => nodeSet.has(e.data.source) && nodeSet.has(e.data.target));

    if (cy) {
      cy.destroy();
      cy = null;
    }
    cy = cytoscape({
      container: graphContainer,
      elements: [...nodes, ...keptEdges],
      style: [
        {
          selector: "node",
          style: {
            "background-color": "data(color)",
            width: "data(size)",
            height: "data(size)",
            label: "data(label)",
            "font-size": 6,
            color: "#444",
            "text-wrap": "ellipsis",
            "text-max-width": 80,
            "text-valign": "bottom",
            "text-margin-y": 4,
            "border-width": 0,
          },
        },
        {
          selector: "node.highlighted",
          style: { "border-color": "#000", "border-width": 2, color: "#000" },
        },
        {
          selector: "node.dimmed",
          style: {
            "background-color": "#d8d8d8",
            color: "#bbb",
            "text-opacity": 0.4,
            "underlay-opacity": 0,
          },
        },
        {
          selector: "edge",
          style: {
            "line-color": "#c9c9c9",
            width: 1,
            "curve-style": "haystack",
            "haystack-radius": 0,
            opacity: 0.6,
          },
        },
        {
          selector: "edge:selected",
          style: { "line-color": "#4363d8", width: 2, opacity: 1 },
        },
      ],
      layout: { name: "preset" },
      wheelSensitivity: 0.2,
    });

    bindGraphEvents();
    applySearch();
    runLayout();

    setStatus(
      `${nodes.length} packages, ${keptEdges.length} edges ` +
      `(threshold ${(threshold * 100).toFixed(0)}%, top-${topK}, min ${minTags} tags)` +
      (hideIsolated ? ", isolated nodes hidden" : ""),
    );
  }

  function runLayout() {
    if (!cy || cy.nodes().length === 0) {
      if (cy) cy.fit(undefined, 40);
      return;
    }
    setStatus("computing layout…");
    const layout = cy.layout(
      fcoseAvailable
        ? {
            name: "fcose",
            animate: true,
            animationDuration: 600,
            nodeSeparation: 120,
            idealEdgeLength: 80,
            padding: 40,
            quality: "default",
          }
        : {
            name: "cose",
            animate: true,
            animationDuration: 600,
            nodeRepulsion: 8000,
            idealEdgeLength: 80,
            padding: 40,
          },
    );
    layout.one("layoutstop", () => {
      statusEl.textContent = statusEl.textContent.replace("computing layout… ", "");
    });
    layout.run();
  }

  let searchTimer = null;
  function applySearch() {
    if (!cy) return;
    const q = searchInput.value.trim().toLowerCase();
    cy.batch(() => {
      cy.nodes().forEach((n) => {
        n.removeClass("highlighted dimmed");
        if (q && !n.data("pkg").searchText.includes(q)) n.addClass("dimmed");
        else if (q) n.addClass("highlighted");
      });
    });
  }

  function buildTooltip(pkg) {
    const sha = pkg.id;
    const stem = (pkg.filename || "").replace(/\.zip$/i, "");
    const image = stem
      ? `<img class="pkg-image" loading="lazy" alt="" src="${IMAGE_PROXY}/${sha.slice(0, 2)}/${sha}/${stem}.jpg" onerror="this.remove()">`
      : "";
    const rows = [
      ["Title", pkg.title],
      ["Filename", pkg.filename],
      ["Author(s)", pkg.authors.join(", ")],
      ["Release date", pkg.releaseDate],
      ["Tags", pkg.contentTags.join(", ")],
    ];
    let html = rows
      .filter(([, v]) => v)
      .map(([k, v]) => `<tr><th>${k}</th><td>${escapeHtml(v)}</td></tr>`)
      .join("");
    if (pkg.description) {
      html += `<tr><th>Description</th><td>${escapeHtml(pkg.description)}</td></tr>`;
    }
    return image + "<table>" + html + "</table>";
  }

  let tooltipNode = null;
  function showTooltip(node) {
    tooltipNode = node;
    tooltipEl.innerHTML = buildTooltip(node.data("pkg"));
    tooltipEl.hidden = false;
    positionTooltip();
  }

  function positionTooltip() {
    if (tooltipEl.hidden || !tooltipNode || !tooltipNode.inside()) return;
    const rendered = tooltipNode.renderedPosition();
    const rect = graphContainer.getBoundingClientRect();
    let left = rendered.x + 16;
    let top = rendered.y + 16;
    const tipRect = tooltipEl.getBoundingClientRect();
    if (left + tipRect.width > rect.width) left = rendered.x - tipRect.width - 16;
    if (top + tipRect.height > rect.height) top = Math.max(4, rendered.y - tipRect.height - 8);
    tooltipEl.style.left = Math.max(4, left) + "px";
    tooltipEl.style.top = top + "px";
  }

  function hideTooltip() {
    tooltipNode = null;
    tooltipEl.hidden = true;
    tooltipEl.innerHTML = "";
  }

  function bindGraphEvents() {
    cy.on("mouseover", "node", (event) => showTooltip(event.target));
    cy.on("mousemove", "node", positionTooltip);
    cy.on("mouseout", "node", hideTooltip);
    cy.on("tap", "node", (event) => {
      const url = event.target.data("pkg").canonicalUrl;
      if (url) window.open(url, "_blank", "noopener");
    });
    cy.on("render", positionTooltip);
  }

  function bindControlValue(input, valueEl, format) {
    const update = () => { valueEl.textContent = format(input.valueAsNumber); };
    input.addEventListener("input", update);
    update();
  }

  bindControlValue(thresholdInput, document.getElementById("threshold-value"), (v) => `${v}%`);
  bindControlValue(topkInput, document.getElementById("topk-value"), (v) => String(v));
  bindControlValue(mintagInput, document.getElementById("mintag-value"), (v) => String(v));
  bindControlValue(nodesizeInput, document.getElementById("nodesize-value"), (v) => `${v}%`);

  const rebuildControls = [thresholdInput, topkInput, mintagInput, nodesizeInput, hideIsolatedInput];
  for (const control of rebuildControls) {
    control.addEventListener("change", () => {
      if (allPackages) buildGraph();
    });
  }

  searchInput.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applySearch, 150);
  });

  relayoutButton.addEventListener("click", () => {
    if (cy) runLayout();
  });

  reloadButton.addEventListener("click", () => loadData(true));

  async function loadData(force) {
    clearError();
    if (allPackages && !force) {
      buildGraph();
      return;
    }
    reloadButton.disabled = true;
    try {
      setStatus("fetching packages…");
      allPackages = preparePackages(await fetchAllPackages());
      if (allPackages.length === 0) {
        showError("The API returned no packages. The Quaddicted API may be down; try “Reload data” later.");
        setStatus("");
      } else {
        buildGraph();
      }
    } catch (err) {
      setStatus("");
      showError(`Could not load data from the Quaddicted API: ${err.message}. Check your connection and try “Reload data”.`);
    } finally {
      reloadButton.disabled = false;
    }
  }

  let fcoseAvailable = false;
  if (typeof cytoscape !== "function") {
    showError("Cytoscape.js failed to load from the CDN. Check your connection and reload the page.");
  } else {
    if (typeof window.cytoscapeFcose === "function") {
      try {
        cytoscape.use(window.cytoscapeFcose);
        fcoseAvailable = true;
      } catch (err) {
        console.warn("fCoSE registration failed, falling back to CoSE:", err);
      }
    } else {
      console.warn("cytoscape-fcose not loaded, falling back to the built-in CoSE layout.");
    }
    loadData(false);
  }
})();
