# Tag Similarity Map

An interactive map of how tags on [Quaddicted](https://quaddicted.com/reviews/) packages relate to each other, built with [Cytoscape.js](https://js.cytoscape.org/). Tags are nodes; two tags are connected when they appear on the same packages. Node size reflects how often a tag is used, edge thickness reflects similarity.

## Features

- Force-directed graph rendered with Cytoscape.js, plus concentric/circle/grid layouts
- Three similarity metrics: Jaccard (default), cosine, or raw shared-package count
- Live filters: tag category, minimum packages per tag, minimum shared packages per link
- Tag search with autocomplete — jumps to and focuses the tag even if filtered out
- Click a tag to dim everything else and open an info panel with the most similar tags, top-rated packages, and a link to Quaddicted
- Click an edge to see the two tags' overlap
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

Scrapes Quaddicted's package table (currently ~1900 packages, ~880 tags) into `data/packages.json`. The page loads this file; no scraping happens in the browser.

## Tests

```sh
npm install
npm test
```

Runs a headless smoke test of the app: builds the graph from the real data, checks filters/stats, and exercises tag/edge/background interactions.

## Deploy

Push to GitHub and enable GitHub Pages for the branch — no build step required.
