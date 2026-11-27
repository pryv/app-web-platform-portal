import type { ReactNode } from "react";

/**
 * Branding seam. A fork rebrands the portal by replacing this file and
 * `brand.css` (fonts), instead of editing the shell.
 */
// `brand` and `Logo` stay together in this one file on purpose: it is the
// documented seam a fork replaces (README, "Extension points").
// oxlint-disable-next-line react/only-export-components
export const brand = {
  /** Product name, as shown in copy ("your Pryv account"). */
  productName: "Pryv",
  /** The portal's name, shown in the header. */
  portalName: "Platform portal",
} as const;

/** The logo shown in the header. Inline SVG: no image request, nothing for the CSP to allow. */
export function Logo(props: { className?: string }): ReactNode {
  return (
    <svg viewBox="0 0 32 32" role="img" aria-label={brand.productName} className={props.className}>
      <rect width="32" height="32" rx="6" fill="currentColor" />
      <path d="M11 8h7a6 6 0 0 1 0 12h-3v4h-4V8zm4 4v4h3a2 2 0 0 0 0-4h-3z" fill="var(--color-card)" />
    </svg>
  );
}
