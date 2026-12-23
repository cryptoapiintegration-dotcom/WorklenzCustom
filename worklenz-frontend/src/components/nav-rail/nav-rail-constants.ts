// Rail widths mirror --wl-nav-width / --wl-nav-width-collapsed in
// styles/design-tokens.css (hosts need the numbers for margin math).
export const NAV_RAIL_EXPANDED_WIDTH = 216;
export const NAV_RAIL_COLLAPSED_WIDTH = 52;

// Below this viewport width the rail starts collapsed (when the user has no
// saved preference).
export const NAV_RAIL_AUTO_COLLAPSE_BREAKPOINT = 1100;

// Shared panel background / divider for every left-rail host. They resolve to
// the themed CSS custom properties so light and dark stay in one place.
export const NAV_RAIL_BG_LIGHT = 'var(--wl-rail-bg)';
export const NAV_RAIL_BG_DARK = 'var(--wl-rail-bg)';
export const NAV_RAIL_DIVIDER_LIGHT = 'var(--wl-rail-divider)';
export const NAV_RAIL_DIVIDER_DARK = 'var(--wl-rail-divider)';
