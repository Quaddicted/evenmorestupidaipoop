#!/usr/bin/env python3
"""Scrape Quaddicted's package table into data/packages.json.

Source: https://quaddicted.com/reviews/ (The Great Big Table of Quake Packages).
Each row holds a package's sha256, author, filename, title, ratings and tags.
"""

import copy
import json
import re
import sys
import urllib.request
from pathlib import Path

from bs4 import BeautifulSoup

URL = "https://quaddicted.com/reviews/"
OUT = Path(__file__).resolve().parent.parent / "data" / "packages.json"


def fetch(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "tag-similarity-map/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read().decode("utf-8", errors="replace")


def parse(html: str) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    packages = []
    for row in soup.select("tr[id^=sha256_]"):
        cells = row.find_all("td")
        if len(cells) < 6:
            continue
        title_link = cells[4].find("a")
        title = title_link.get_text(strip=True) if title_link else cells[4].get_text(strip=True)
        author_link = cells[2].find("a")
        author = author_link.get_text(strip=True) if author_link else cells[2].get_text(strip=True)
        raw_tags = []
        for span in row.select("span.tag"):
            span = copy.copy(span)
            for button in span.find_all("button"):
                button.decompose()
            raw_tags.append(span.get_text(strip=True))
        tags = sorted({re.sub(r"^[+-]\s*", "", t) for t in raw_tags if t})
        try:
            rating = float(cells[5].get_text(strip=True))
        except ValueError:
            rating = None
        try:
            ratings_count = int(cells[7].get_text(strip=True) or 0)
        except ValueError:
            ratings_count = 0
        packages.append(
            {
                "id": row["id"].removeprefix("sha256_"),
                "title": title,
                "author": author,
                "filename": cells[3].get_text(strip=True),
                "rating": rating,
                "ratingsCount": ratings_count,
                "tags": sorted(set(tags)),
            }
        )
    return packages


def main() -> None:
    print(f"Fetching {URL} ...")
    html = fetch(URL)
    packages = parse(html)
    if not packages:
        sys.exit("ERROR: no packages parsed — page structure may have changed.")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(packages, ensure_ascii=False), encoding="utf-8")
    n_tags = len({t for p in packages for t in p["tags"]})
    print(f"Wrote {len(packages)} packages ({n_tags} distinct tags) to {OUT}")


if __name__ == "__main__":
    main()
