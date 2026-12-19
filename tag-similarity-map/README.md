# Package Similarity Map

An interactive map of how packages on [Quaddicted](https://quaddicted.com/reviews/) relate to each other through their **shared tags**, built with [Cytoscape.js](https://js.cytoscape.org/). Packages are nodes (bigger = higher rated); two packages are connected when they share tags, with edge thickness reflecting tag-set similarity.

## Features

- Force-directed graph rendered with Cytoscape.js, plus concentric/circle/grid layouts
- Three similarity metrics: Jaccard (default), cosine, or raw shared-tag count
- Live filters: how many packages to show (top rated first), minimum shared tags per link, and which tag categories count toward similarity (e.g. only theme tags)
- Package search with autocomplete — shows the package even if it is outside the current top-N view
- Click a package to dim everything else and open an info panel with its tags, ratings, the most similar packages, and a link to Quaddicted
- Click an edge to see the two packages and exactly which tags they share
- Loading and error states with a hint on how to regenerate data

## Run locally

The app is static — serve the folder over HTTP (fetch does not work from `file://`):

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Refresh data

```sh
python3 scripts/scrape.py
```

Scrapes Quaddicted's package table (currently ~1900 packages, ~880 tags) into `data/packages.json`. Pairwise tag overlap for all packages is computed in the browser on load (~1–2 s). The page loads this file; no scraping happens in the browser.

## Tests

```sh
npm install
npm test
```

Runs a headless smoke test of the app: builds the graph from the real data, checks filters/stats, and exercises package/edge/background interactions.

## Deploy

Push to GitHub and enable GitHub Pages for the branch — no build step required.
