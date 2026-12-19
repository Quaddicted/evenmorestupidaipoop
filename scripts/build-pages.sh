#!/usr/bin/env bash
# Builds the GitHub Pages site into <stage-dir>, auto-discovering projects.
#
# Every top-level directory is treated as a project. A project is deployed
# when one of the following yields an index.html:
#   1. a committed static site, taken (in this order) from
#        <project>/web/index.html
#        <project>/site/index.html
#        <project>/public/index.html
#        <project>/dist/index.html   (committed build output)
#        <project>/index.html         (project root)
#   2. otherwise, if <project>/package.json defines a "build" script:
#        npm ci && npm run build      (vite projects additionally get --base=./
#                                      so the site works from the subpath)
#      with the output taken from <project>/dist/
#
# A project without a site, or one whose build fails, is skipped with a
# warning and never breaks the rest of the deployment.
#
# usage: build-pages.sh <stage-dir> [repo-root]
#        repo-root defaults to the parent of this script; pass it explicitly
#        when building PR previews from an extracted git archive.
set -uo pipefail

STAGE="${1:?usage: build-pages.sh <stage-dir> [repo-root]}"
ROOT="${2:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
STAGE="$(cd "$(dirname "$STAGE")" && pwd)/$(basename "$STAGE")"

rm -rf "$STAGE"
mkdir -p "$STAGE"

copy_site() { # $1 = source dir containing index.html, $2 = destination dir
  mkdir -p "$2"
  tar -C "$1" \
    --exclude=node_modules --exclude=target --exclude=.git \
    -cf - . | tar -C "$2" -xf -
}

deployed=()

for d in "$ROOT"/*/; do
  proj="$(basename "$d")"
  case "$proj" in
    scripts) continue ;;
  esac
  dst="$STAGE/$proj"
  ok=""
  for candidate in web site public dist .; do
    if [ -f "$d/$candidate/index.html" ]; then
      echo "::group::Deploy project '$proj' (static from $candidate)"
      copy_site "$d/$candidate" "$dst"
      echo "::endgroup::"
      ok=1
      break
    fi
  done
  if [ -z "$ok" ] && [ -f "$d/package.json" ] && grep -q '"build"' "$d/package.json"; then
    echo "::group::Deploy project '$proj' (npm build)"
    if (
      cd "$d"
      npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund
      if grep -q '"vite"' package.json; then
        npm run build -- --base=./
      else
        npm run build
      fi
    ); then
      if [ -f "$d/dist/index.html" ]; then
        copy_site "$d/dist" "$dst"
        ok=1
      fi
    fi
    echo "::endgroup::"
  fi
  if [ -n "$ok" ]; then
    echo "Deployed '$proj' to /$proj/"
    deployed+=("$proj")
  else
    echo "::warning::project '$proj' has no deployable site and was skipped"
  fi
done

# Landing page linking to every deployed project.
{
  cat > "$STAGE/index.html" <<'HTML'
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>evenmorestupidaipoop</title>
<style>
body { font-family: system-ui, sans-serif; background: #14161c; color: #d8dce6;
       display: flex; justify-content: center; min-height: 100vh; margin: 0; }
main { max-width: 640px; padding: 48px 24px; }
h1 { color: #ff9d3c; }
ul { line-height: 2; font-size: 16px; }
a { color: #5aa7ff; text-decoration: none; }
a:hover { text-decoration: underline; }
.hint { color: #8a91a3; font-size: 13px; margin-top: 32px; }
</style>
</head>
<body><main>
<h1>evenmorestupidaipoop</h1>
<p>Projects hosted in this repository:</p>
<ul>
HTML
  if [ "${#deployed[@]}" -eq 0 ]; then
    echo "  <li><em>no projects deployed yet</em></li>" >> "$STAGE/index.html"
  fi
  for proj in "${deployed[@]}"; do
    printf '  <li><a href="./%s/">%s</a></li>\n' "$proj" "$proj" >> "$STAGE/index.html"
  done
  cat >> "$STAGE/index.html" <<'HTML'
</ul>
<p class="hint">Each subdirectory of the repository is deployed under
<code>/&lt;project&gt;/</code> by <code>scripts/build-pages.sh</code>.</p>
</main></body></html>
HTML
}

echo "Site stage contains:"
find "$STAGE" -maxdepth 1 -mindepth 1 | sort
