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
 * The Set the Edge "SE" monogram: a rounded S beside three speed bars that read
 * as an E, slanted forward. Drawn from simple shapes so it needs no font and stays
 * crisp at favicon size. public/favicon.svg in each app is the same drawing on a transparent background.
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
        {/* S: one thick stroke with two round turns, so it reads as an S, not a 5 */}
        <path
          d="M18.75 11.5H9.6a4.25 4.25 0 0 0 0 8.5h2.3a4.25 4.25 0 0 1 0 8.5H2.75"
          stroke={ink}
          strokeWidth="5"
        />
        {/* E */}
        <rect x="21.5" y="9" width="15.5" height="5" fill={accent} />
        <rect x="21.5" y="17.5" width="13" height="5" fill={ink} />
        <rect x="21.5" y="26" width="15.5" height="5" fill={ink} />
      </g>
    </svg>
  );
}

/**
 * The X's and O's play diagram with the orange route arrow. This is the app
 * icon (see scripts/brand/build-icons.py); use `tone="light"` on green.
 */
export function BrandPlayMark({
  className,
  tone = "dark",
  ...props
}: Omit<SVGProps<SVGSVGElement>, "viewBox"> & { tone?: "dark" | "light" }) {
  const ink =
    tone === "light"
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
      <g stroke={ink} strokeWidth="2.7" strokeLinecap="round">
        <path d="M3.8 15.8l5.4 5.4M9.2 15.8l-5.4 5.4" />
        <path d="M11.8 7.8l5.4 5.4M17.2 7.8l-5.4 5.4" />
        <path d="M22.3 3.8l5.4 5.4M27.7 3.8l-5.4 5.4" />
        <circle cx="8.5" cy="29" r="3.1" />
        <circle cx="17" cy="22.5" r="3.1" />
        <circle cx="26" cy="18" r="3.1" />
      </g>
      <path d="M13 36.5Q31 35.5 34 14" stroke={accent} strokeWidth="3.2" strokeLinecap="round" />
      <path d="M34.2 5.5l5 9.6-11.2-1.4z" fill={accent} />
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
