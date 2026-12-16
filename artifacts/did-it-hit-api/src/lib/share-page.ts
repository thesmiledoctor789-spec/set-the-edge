import type { Request } from "express";
import { brand } from "./brand";

function html(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}

export function sharePage({
  title,
  description,
  canonical,
  request,
}: {
  title: string;
  description: string;
  canonical: string;
  request: Request;
}) {
  // The site lives under a path (/did-it-hit), so join by hand: new URL("/x", origin)
  // would drop that path and point at the suite root.
  const origin = brand.site_url.replace(/\/+$/, "");
  const pageUrl = `${origin}/${canonical.replace(/^\/+/, "")}`;
  const imageUrl = `${origin}/og-image.png`;
  const safeUrl = html(pageUrl);
  const safeTitle = html(title);
  const safeDescription = html(description);
  const safeImage = html(imageUrl);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${safeTitle}</title>
  <meta name="description" content="${safeDescription}">
  <link rel="canonical" href="${safeUrl}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${html(brand.name)}">
  <meta property="og:title" content="${safeTitle}">
  <meta property="og:description" content="${safeDescription}">
  <meta property="og:url" content="${safeUrl}">
  <meta property="og:image" content="${safeImage}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${safeTitle}">
  <meta name="twitter:description" content="${safeDescription}">
  <meta name="twitter:image" content="${safeImage}">
  <meta http-equiv="refresh" content="1;url=${safeUrl}">
  <script>window.location.replace(${JSON.stringify(pageUrl)})</script>
</head>
<body style="font-family:system-ui,sans-serif;background:#0c0f17;color:#f5f6fa;padding:2rem">
  <main>
    <h1>${safeTitle}</h1>
    <p>${safeDescription}</p>
    <p>Opening ${html(brand.name)}…</p>
    <a href="${safeUrl}" style="color:#30cc78">Continue to the public record</a>
  </main>
</body>
</html>`;
}

export function escapeHtml(value: string) {
  return html(value);
}
