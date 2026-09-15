import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const brandDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workspaceDirectory = resolve(brandDirectory, "..", "..");
const sourcePath = join(brandDirectory, "assets", "di-mark.svg");
const sourceSvg = readFileSync(sourcePath, "utf8").trim() + "\n";

const artifactDirectories = [
  "main-menu",
  "draft-assistant",
  "redraft",
  "record-predictor",
  "vegas-value",
].map((artifact) => join(workspaceDirectory, "artifacts", artifact, "public"));

const manifest = `${JSON.stringify(
  {
    name: "DraftIQu",
    short_name: "DraftIQu",
    start_url: "./",
    scope: "./",
    display: "standalone",
    background_color: "#111111",
    theme_color: "#FFC21A",
    icons: [
      {
        src: "./icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "./icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  },
  null,
  2,
)}\n`;

const generatedSvg = (width) =>
  sourceSvg.replace('width="180" height="180"', `width="${width}" height="${width}"`);

function renderPng(source, target, size) {
  mkdirSync(dirname(target), { recursive: true });
  try {
    execFileSync("magick", [
      "-background",
      "none",
      source,
      "-resize",
      `${size}x${size}`,
      "-strip",
      `PNG32:${target}`,
    ]);
  } catch (error) {
    try {
      execFileSync("convert", [
        "-background",
        "none",
        source,
        "-resize",
        `${size}x${size}`,
        "-strip",
        `PNG32:${target}`,
      ]);
    } catch {
      throw new Error(
        `Unable to render ${target}: ImageMagick (magick or convert) is required.`,
        { cause: error },
      );
    }
  }
}

for (const publicDirectory of artifactDirectories) {
  mkdirSync(publicDirectory, { recursive: true });

  writeFileSync(join(publicDirectory, "favicon.svg"), sourceSvg);
  writeFileSync(join(publicDirectory, "logo.svg"), generatedSvg(48));
  writeFileSync(join(publicDirectory, "site.webmanifest"), manifest);

  renderPng(sourcePath, join(publicDirectory, "favicon.png"), 256);
  renderPng(sourcePath, join(publicDirectory, "favicon-16x16.png"), 16);
  renderPng(sourcePath, join(publicDirectory, "favicon-32x32.png"), 32);
  renderPng(sourcePath, join(publicDirectory, "apple-touch-icon.png"), 180);
  renderPng(sourcePath, join(publicDirectory, "icon-192.png"), 192);
  renderPng(sourcePath, join(publicDirectory, "icon-512.png"), 512);
}
