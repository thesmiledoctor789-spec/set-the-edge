import type { SVGProps } from "react";

export type BrandLogoProps = Omit<SVGProps<SVGSVGElement>, "viewBox">;

/**
 * The canonical DraftIQu DI mark.
 *
 * The component intentionally keeps accepting the original `className`-only
 * API. Additional SVG attributes are supported so a host can add accessible
 * labelling or sizing without recreating the mark.
 */
export function BrandLogo({ className, ...props }: BrandLogoProps) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <rect
        width="40"
        height="40"
        rx="9"
        fill="hsl(var(--brand-logo-surface, 220 6% 7%))"
      />
      {/* Tightening is applied via dx on the second glyph instead of
          letter-spacing: SVG adds letter-spacing after the last glyph too,
          which skews text-anchor="middle" centering. */}
      <text
        x="20"
        y="20"
        textAnchor="middle"
        dominantBaseline="central"
        fontFamily="'Outfit', sans-serif"
        fontWeight="900"
        fontStyle="italic"
        fontSize="21"
      >
        <tspan fill="hsl(var(--brand-logo-foreground, 0 0% 96%))">D</tspan>
        <tspan dx="-1" fill="hsl(var(--brand-logo-accent, 45 100% 55%))">
          I
        </tspan>
      </text>
    </svg>
  );
}

export function BrandWordmark({ className }: { className?: string }) {
  return (
    <span className={["brand-wordmark", className].filter(Boolean).join(" ")}>
      <span style={{ fontStyle: "italic" }}>Draft</span>
      <span style={{ fontStyle: "italic", color: "hsl(var(--primary))" }}>IQ</span>
      <sub
        style={{
          fontStyle: "italic",
          color: "hsl(var(--primary))",
          fontSize: "0.55em",
          fontWeight: 800,
          marginLeft: "-0.02em",
          bottom: 0,
        }}
      >
        u
      </sub>
    </span>
  );
}
