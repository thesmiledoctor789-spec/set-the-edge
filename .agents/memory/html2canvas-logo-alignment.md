---
name: html2canvas image/text vertical alignment
description: Why images look "raised" above text in html2canvas exports and how to verify/fix
---
Rule: html2canvas(-pro) draws text ~3px lower than the browser while images stay at their layout position, so flex/grid-centered logos look raised in exported PDFs even though the DOM looks perfect.

**Why:** the library re-derives text baselines from font metrics instead of using browser layout; discovered while fixing the record-predictor PDF export where the flex-centering fix alone did not help.

**How to apply:** in export-only DOM, use inline-block + vertical-align:middle for images and add `position:relative; top:3px` to match the lowered text. To verify without a browser tool, add a temporary `?pdfdebug=1` path that runs html2canvas on the export node after all imgs load (`img.complete` promises, setTimeout 0 — longer delays miss the screenshot capture window) and appends the canvas fixed at top; then screenshot and crop/zoom with PIL to compare.
