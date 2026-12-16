import type { HTMLAttributes, ReactNode } from "react";

import { BrandLogo, BrandWordmark } from "./BrandLogo";

export type BrandHeaderVariant =
  | "marketing"
  | "tool"
  | "application"
  | "compact";

export type BrandWordmarkOption = boolean | "responsive";

export interface BrandIdentityProps {
  /** Controls the intentional logo sizing for the surrounding product context. */
  variant?: BrandHeaderVariant;
  /**
   * Render the wordmark. `"responsive"` and `hideOnMobile` hide it at narrow
   * widths while retaining the canonical SE mark.
   */
  wordmark?: BrandWordmarkOption;
  hideOnMobile?: boolean;
  /** Optional badge slot for contextual product information. */
  badge?: ReactNode;
  className?: string;
}

/**
 * Canonical SE mark + wordmark identity used by all Set the Edge header variants.
 *
 * This is deliberately a presentational component. Navigation and account
 * controls remain owned by each host application and can sit beside it.
 */
export function BrandIdentity({
  variant = "marketing",
  wordmark = true,
  hideOnMobile = false,
  badge,
  className,
}: BrandIdentityProps) {
  const showWordmark = wordmark !== false;
  const responsiveWordmark =
    showWordmark && (wordmark === "responsive" || hideOnMobile);
  const identityClassName = [
    "brand-identity",
    `brand-identity--${variant}`,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={identityClassName} aria-label="Set the Edge">
      <BrandLogo className="brand-identity__logo" aria-hidden="true" />
      {showWordmark ? (
        <BrandWordmark
          className={
            responsiveWordmark
              ? "brand-identity__wordmark brand-identity__wordmark--responsive"
              : "brand-identity__wordmark"
          }
        />
      ) : null}
      {badge !== undefined && badge !== null ? (
        <span className="brand-identity__badge">{badge}</span>
      ) : null}
    </span>
  );
}

export interface BrandHeaderProps
  extends Omit<HTMLAttributes<HTMLElement>, "children"> {
  children?: ReactNode;
  variant?: BrandHeaderVariant;
  /**
   * Optional second row for tool-specific tabs or status content. The primary
   * row always renders `children` untouched inside the inner shell.
   */
  secondaryContent?: ReactNode;
  className?: string;
  innerClassName?: string;
}

/**
 * Shared semantic header shell. It owns only layout/chrome; callers retain
 * complete control over links, buttons, menus, and other children.
 */
export function BrandHeader({
  children,
  variant = "marketing",
  secondaryContent,
  className,
  innerClassName,
  ...headerProps
}: BrandHeaderProps) {
  const headerClassName = [
    "brand-header",
    `brand-header--${variant}`,
    className,
  ]
    .filter(Boolean)
    .join(" ");
  const innerClassNames = ["brand-header__inner", innerClassName]
    .filter(Boolean)
    .join(" ");

  return (
    <header
      {...headerProps}
      className={headerClassName}
      data-brand-variant={variant}
    >
      <div className={innerClassNames}>{children}</div>
      {secondaryContent !== undefined && secondaryContent !== null ? (
        <div className="brand-header__secondary">{secondaryContent}</div>
      ) : null}
    </header>
  );
}