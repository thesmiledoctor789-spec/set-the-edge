import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const artifactRoot = resolve(import.meta.dirname, "..");
const workspaceRoot = resolve(artifactRoot, "..", "..");
const origin = "https://bestballdraftassistant.com";
const artifacts = [
  { name: "main-menu", base: "/" },
  { name: "draft-assistant", base: "/best-ball/" },
  { name: "redraft", base: "/redraft/" },
  { name: "record-predictor", base: "/record-predictor/" },
  { name: "vegas-value", base: "/vegas-value/" },
];

const iconLinks = [
  "%BASE_URL%favicon.svg",
  "%BASE_URL%favicon-32x32.png",
  "%BASE_URL%favicon-16x16.png",
  "%BASE_URL%favicon.png",
  "%BASE_URL%apple-touch-icon.png",
];
const pngDimensions = {
  "favicon-16x16.png": 16,
  "favicon-32x32.png": 32,
  "favicon.png": 256,
  "apple-touch-icon.png": 180,
  "icon-192.png": 192,
  "icon-512.png": 512,
};
const pngSignature = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

function readArtifactIndex(name) {
  return readFileSync(resolve(workspaceRoot, "artifacts", name, "index.html"), "utf8");
}

function readMeta(html, pattern, label) {
  const match = html.match(pattern);
  assert.ok(match, `missing ${label}`);
  return match[1];
}

test("production HTML uses absolute canonical and social URLs", () => {
  for (const { name, base } of artifacts) {
    const html = readArtifactIndex(name);
    const pageUrl = `${origin}${base}`;
    const imageUrl = `${pageUrl}opengraph.jpg`;

    assert.equal(
      readMeta(html, /<link rel="canonical" href="([^"]+)"/, "canonical URL"),
      pageUrl,
      `${name} canonical URL`,
    );
    assert.equal(
      readMeta(html, /<meta property="og:url" content="([^"]+)"/, "og:url"),
      pageUrl,
      `${name} og:url`,
    );
    assert.equal(
      readMeta(html, /<meta property="og:image" content="([^"]+)"/, "og:image"),
      imageUrl,
      `${name} og:image`,
    );
    assert.equal(
      readMeta(html, /<meta name="twitter:image" content="([^"]+)"/, "twitter:image"),
      imageUrl,
      `${name} twitter:image`,
    );
  }
});

test("production HTML keeps BASE_URL for every icon and manifest link", () => {
  for (const { name } of artifacts) {
    const html = readArtifactIndex(name);
    const hrefs = [
      ...html.matchAll(
        /<link\b[^>]*\brel="(?:icon|apple-touch-icon)"[^>]*\bhref="([^"]+)"/g,
      ),
    ].map((match) => match[1]);

    assert.deepEqual(hrefs, iconLinks, `${name} icon links`);
    assert.equal(
      readMeta(html, /<link rel="manifest" href="([^"]+)"/, "manifest link"),
      "%BASE_URL%site.webmanifest",
      `${name} manifest link`,
    );
  }
});

test("copied favicon SVGs match the canonical brand mark", () => {
  const canonical = readFileSync(
    resolve(workspaceRoot, "lib", "brand", "assets", "di-mark.svg"),
    "utf8",
  ).trimEnd();

  for (const { name } of artifacts) {
    const copied = readFileSync(
      resolve(workspaceRoot, "artifacts", name, "public", "favicon.svg"),
      "utf8",
    ).trimEnd();
    assert.equal(copied, canonical, `${name} favicon.svg`);
  }
});

test("branded PNG assets have valid signatures and expected dimensions", () => {
  for (const { name } of artifacts) {
    for (const [filename, dimension] of Object.entries(pngDimensions)) {
      const png = readFileSync(
        resolve(workspaceRoot, "artifacts", name, "public", filename),
      );
      assert.deepEqual(
        png.subarray(0, pngSignature.length),
        pngSignature,
        `${name}/${filename} PNG signature`,
      );
      assert.equal(png.toString("ascii", 12, 16), "IHDR", `${name}/${filename} IHDR`);
      assert.equal(png.readUInt32BE(16), dimension, `${name}/${filename} width`);
      assert.equal(png.readUInt32BE(20), dimension, `${name}/${filename} height`);
    }
  }
});

test("web manifests point to the packaged icon paths", () => {
  for (const { name } of artifacts) {
    const manifest = JSON.parse(
      readFileSync(
        resolve(workspaceRoot, "artifacts", name, "public", "site.webmanifest"),
        "utf8",
      ),
    );
    assert.deepEqual(
      manifest.icons.map(({ src, sizes, type }) => ({ src, sizes, type })),
      [
        { src: "./icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "./icon-512.png", sizes: "512x512", type: "image/png" },
      ],
      `${name} manifest icon paths`,
    );
  }
});