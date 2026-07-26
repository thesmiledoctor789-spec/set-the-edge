export function BrandLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" className={className} xmlns="http://www.w3.org/2000/svg">
      <rect width="40" height="40" rx="9" fill="#111111" />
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
        <tspan fill="#ffffff">D</tspan>
        <tspan dx="-1" fill="#FFC21A">I</tspan>
      </text>
    </svg>
  );
}

export function BrandWordmark({ className }: { className?: string }) {
  return (
    <span className={className}>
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
