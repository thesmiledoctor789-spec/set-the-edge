import type { SVGProps } from "react";

export type BrandLogoProps = Omit<SVGProps<SVGSVGElement>, "viewBox"> & {
  /**
   * "mark" draws the SE monogram on a transparent background, for light
   * pages. "badge" draws it on the green rounded square used for favicons and
   * app icons, for places where the surrounding color is unknown.
   */
  variant?: "mark" | "badge";
};

/**
 * The Set the Edge "SE" monogram: a block S beside three speed bars that read
 * as an E, slanted forward. Drawn from rectangles so it needs no font and stays
 * crisp at favicon size. public/favicon.svg in each app is the badge variant.
 */
export function BrandLogo({ className, variant = "mark", ...props }: BrandLogoProps) {
  const badge = variant === "badge";
  const ink = badge
    ? "hsl(var(--brand-logo-foreground, 44 60% 97%))"
    : "hsl(var(--brand-logo-ink, 163 48% 17%))";
  const accent = "hsl(var(--brand-logo-accent, 19 70% 50%))";
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      {badge ? (
        <rect width="40" height="40" rx="9" fill="hsl(var(--brand-logo-surface, 163 48% 17%))" />
      ) : null}
      <g transform="translate(5 0) skewX(-14)">
        {/* S */}
        <rect x="3" y="9" width="15.5" height="5" fill={ink} />
        <rect x="3" y="9" width="5" height="13.5" fill={ink} />
        <rect x="3" y="17.5" width="15.5" height="5" fill={ink} />
        <rect x="13.5" y="17.5" width="5" height="13.5" fill={ink} />
        <rect x="3" y="26" width="15.5" height="5" fill={ink} />
        {/* E */}
        <rect x="21.5" y="9" width="15.5" height="5" fill={accent} />
        <rect x="21.5" y="17.5" width="13" height="5" fill={ink} />
        <rect x="21.5" y="26" width="15.5" height="5" fill={ink} />
      </g>
    </svg>
  );
}

export function BrandWordmark({ className }: { className?: string }) {
  return (
    <span className={["brand-wordmark", className].filter(Boolean).join(" ")}>
      <span style={{ fontStyle: "italic", color: "hsl(var(--brand-green, 163 48% 17%))" }}>SetThe</span>
      <span style={{ fontStyle: "italic", color: "hsl(var(--brand-logo-accent, 19 70% 50%))" }}>Edge</span>
    </span>
  );
}
