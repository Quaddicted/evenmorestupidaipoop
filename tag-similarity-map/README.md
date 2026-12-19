# tag-similarity-map

A 2D map of relationships between singleplayer Quake packages on
[Quaddicted.com](https://www.quaddicted.com/), rendered with
[Cytoscape.js](https://js.cytoscape.org/) and the fCoSE force-directed layout.

Every singleplayer Quake package with enough comparable content tags is a node,
labeled with its filename. Similarity is the Jaccard index over each package's
content tags (after an ignore list of non-content keys such as `filename`,
`title`, `author` or `release_date`). An edge is kept when the similarity is at
or above a threshold and both nodes are among each other's top-k most similar
neighbors; packages with fewer tags than a configurable minimum are excluded.

The similarity computation uses an inverted tag index, so it scales with the
number of co-occurring tag pairs instead of the square of the package count,
and it runs entirely in the visitor's browser.

## Usage

- Hover a node for its title, author(s), themes, description and screenshot.
- Click a node to open the package's canonical page at Quaddicted.com.
- Type in the search box to highlight packages by filename or title.
- Tune similarity threshold, top-k, minimum tag count, node size and isolated
  node visibility live — the graph rebuilds from cached data, no refetch.
- "Relayout" recomputes the fCoSE layout; "Reload data" re-fetches from the API.

## Running

Fully static, no build step: serve this directory with any static file server
(or just open `index.html` — data is fetched directly from the Quaddicted API
in the browser, which allows cross-origin requests).

```sh
python3 -m http.server 8000
```

Data and API by [Quaddicted.com](https://www.quaddicted.com/), licensed under a
[Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License](https://creativecommons.org/licenses/by-nc-sa/4.0/).
