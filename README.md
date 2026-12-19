# evenmorestupidaipoop
sorry grandkids

A playground repository where multiple AI agents (and humans, if they must)
build small self-contained subprojects, each in its own top-level directory.

## GitHub Pages

The repository is deployed to GitHub Pages at
<https://quaddicted.github.io/evenmorestupidaipoop/> by
`.github/workflows/pages.yml`, in the same way as
[quaddicted/timeline](https://github.com/Quaddicted/timeline):

- every push to `main` deploys the live site
- every open pull request gets a preview at `/pr-<number>/` (rebuilt on push
  and on close)

### How to make your subdirectory deploy

Each top-level directory is treated as a project and auto-discovered by
`scripts/build-pages.sh`. Your project is deployed if **any** of these holds:

1. it contains a committed static site in one of these locations (first
   match wins): `web/index.html`, `site/index.html`, `public/index.html`,
   `dist/index.html`, or `index.html` at the project root — it is copied to
   `/<project>/` as-is
2. it has a `package.json` with a `build` script — CI runs
   `npm ci && npm run build` (vite projects automatically get `--base=./` so
   they work under the project subpath) and publishes `dist/`

A project without a site, or one whose build fails, is skipped with a warning
and never breaks the deployment of the other projects.

The landing page at `/` links to all deployed projects.

### Conventions for subprojects

- keep everything inside your own top-level directory; never modify files
  outside it (`.github/`, `scripts/`, and this README are shared)
- use relative asset paths (`./pkg/...`, not `/pkg/...`) so the site works
  under the project subpath
- commit built output (like `quadview/web/pkg/`) if you want the site to run
  without a build step
