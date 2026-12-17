import React, { useState, useRef, useEffect, useId } from "react";
import type { HTMLAttributes } from "react";
import { DID_IT_HIT_URL, SIMS_URL, isExternalSuiteLink } from "./suiteLinks";

export interface ProductNavigationProps extends HTMLAttributes<HTMLElement> {
  /**
   * Which top-level product is current. Omit (or pass 'home') on the home
   * page; pass 'none' on pages that belong to no product (pricing, FAQ,
   * account) so nothing is highlighted.
   */
  activeProduct?: 'home' | 'league-iq' | 'rankings' | 'trade-calculator' | 'draft-tools' | 'analysis' | 'none';
}

/**
 * Shared global product navigation to unify Set the Edge suite.
 * Relies on simple cross-artifact href routing.
 */
export function ProductNavigation({ activeProduct, className, ...props }: ProductNavigationProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hoverOpenedRef = useRef(false);
  // Unique per instance so responsive copies of the nav never share a menu id.
  const menuId = `brand-product-nav-menu-${useId()}`;

  const homeActive = activeProduct === undefined || activeProduct === 'home';
  const wrapperClass = ["brand-product-nav", className].filter(Boolean).join(" ");

  // Handle click outside to close
  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    // Stop propagation so draft hotkeys don't fire when nav is focused
    event.stopPropagation();
    
    if (event.key === "Escape") {
      setIsOpen(false);
      triggerRef.current?.focus();
    }
  };

  return (
    <nav className={wrapperClass} aria-label="Product suite" onKeyDown={handleKeyDown} {...props}>
      <a 
        href="/" 
        className={`brand-product-nav__link ${homeActive ? "brand-product-nav__link--active" : ""}`}
        aria-current={homeActive ? "page" : undefined}
      >
        Home
      </a>
      <a 
        href="/leagues" 
        className={`brand-product-nav__link ${activeProduct === 'league-iq' ? "brand-product-nav__link--active" : ""}`}
        aria-current={activeProduct === 'league-iq' ? "page" : undefined}
      >
        League Hub
      </a>
      <a
        href="/rankings"
        className={`brand-product-nav__link ${activeProduct === 'rankings' ? "brand-product-nav__link--active" : ""}`}
        aria-current={activeProduct === 'rankings' ? "page" : undefined}
      >
        Rankings
      </a>
      <a
        href="/trade-calculator"
        className={`brand-product-nav__link ${activeProduct === 'trade-calculator' ? "brand-product-nav__link--active" : ""}`}
        aria-current={activeProduct === 'trade-calculator' ? "page" : undefined}
      >
        Trades
      </a>
      
      <div 
        ref={containerRef}
        className={`brand-product-nav__dropdown-group ${activeProduct === 'draft-tools' ? "brand-product-nav__group--active" : ""}`}
        data-state={isOpen ? "open" : "closed"}
        onMouseEnter={() => {
          hoverOpenedRef.current = true;
          setIsOpen(true);
        }}
        onMouseLeave={() => {
          hoverOpenedRef.current = false;
          setIsOpen(false);
        }}
      >
        <button
          ref={triggerRef}
          type="button"
          aria-expanded={isOpen}
          aria-controls={menuId}
          aria-current={activeProduct === 'draft-tools' ? "page" : undefined}
          className="brand-product-nav__link brand-product-nav__dropdown-trigger"
          onClick={(event) => {
            // A pointer click follows mouseenter, which has already opened
            // the menu. Do not immediately toggle it closed in that sequence.
            // Consume that one hover provenance so subsequent pointer clicks
            // (including touch taps) retain normal toggle behavior.
            if (event.detail > 0 && hoverOpenedRef.current) {
              hoverOpenedRef.current = false;
              setIsOpen(true);
              return;
            }
            // Keyboard activation (detail === 0) always retains toggle
            // behavior, even if focus was returned while the pointer remains
            // over the trigger.
            hoverOpenedRef.current = false;
            setIsOpen((prev) => !prev);
          }}
        >
          Draft Tools
          <svg className="brand-product-nav__dropdown-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        <div id={menuId} className="brand-product-nav__dropdown-menu">
          <a href="/redraft/" className="brand-product-nav__dropdown-link" tabIndex={isOpen ? 0 : -1}>Redraft Assistant</a>
          <a href="/best-ball/" className="brand-product-nav__dropdown-link" tabIndex={isOpen ? 0 : -1}>Best Ball Assistant</a>
        </div>
      </div>
      
      <a 
        href="/record-predictor/" 
        className={`brand-product-nav__link ${activeProduct === 'analysis' ? "brand-product-nav__link--active" : ""}`}
        aria-current={activeProduct === 'analysis' ? "page" : undefined}
      >
        Analysis
      </a>
      <a
        href={SIMS_URL}
        className="brand-product-nav__link"
        {...(isExternalSuiteLink(SIMS_URL) ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        Sims
      </a>
      <a href={DID_IT_HIT_URL} className="brand-product-nav__link">
        Did It Hit?
      </a>
    </nav>
  );
}
