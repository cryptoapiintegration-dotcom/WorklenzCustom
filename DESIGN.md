# Worklenz UI Design Instructions

Last updated: 2026-04-23

This file defines the UI design rules for this repository. Use it as the source of truth when creating or modifying UI in:
- `worklenz-frontend`
- `worklenz-client-portal`

## 1. Design Principles

- Build for clarity first: dense product UI is acceptable, confusion is not.
- Preserve consistency with existing Worklenz patterns before introducing new visual language.
- Prefer Ant Design components and design tokens over custom primitives.
- Every UI change must work in both `light` and `dark` themes.
- Every user-facing string must be localized; no hardcoded UI text.

## 2. Theming and Tokens

Use theme tokens from Ant Design `ConfigProvider` and `theme.useToken()`.

Baseline repo tokens currently include:
- `colorPrimary: #1890ff`
- `borderRadius: 6`
- `colorBgLayout`: `#f5f5f5` (light), `#141414` (dark)
- `colorBgContainer`: `#ffffff` (light), `#1f1f1f` (dark)
- `colorText`: `rgba(0,0,0,0.88)` (light), `rgba(255,255,255,0.85)` (dark)
- `colorTextSecondary`: `rgba(0,0,0,0.65)` (light), `rgba(255,255,255,0.65)` (dark)

### Rules
- Do not hardcode one-off hex colors inside components when an existing token can express the same intent.
- For conditional theme values, prefer token-driven variants or centralized helper utilities.
- Keep component radii aligned with the system (`8` for sidebar rows, property controls and sub-task row hover, `6` for chips and icon buttons, `8` for larger containers/cards/tables).

### Density tokens

Dense surfaces (sidebar rows, task properties, sub-task rows) read their metrics from CSS custom properties in
`worklenz-frontend/src/styles/design-tokens.css` (light in `:root`, dark in `html.dark, html[data-theme='dark']`).
AntD component tokens for sidebar menus and property controls live in `config/theme.config.ts`
(`getSidebarMenuTheme`, `getPropertyControlTheme`, `DENSITY`) and must mirror the same numbers.

| Token | Value |
|---|---|
| `--wl-nav-item-height` / `--wl-prop-height` | `28px` |
| `--wl-subtask-row-height` | `36px` |
| `--wl-nav-width` / `--wl-nav-width-collapsed` | `216px` / `52px` |
| `--wl-font-size-control` / `--wl-font-weight-control` / `--wl-line-height-control` | `0.8125rem` / `500` / `16px` |
| `--wl-radius-control` / `--wl-radius-chip` | `8px` / `6px` |
| `--wl-icon-size` / `--wl-icon-size-lg` | `14px` / `16px` |
| `--wl-motion-fast` | `120ms` (`background-color`/`color`/`opacity` only; none under `prefers-reduced-motion`) |
| `--wl-fill-hover` / `--wl-fill-active` / `--wl-fill-selected` | themed (see file) |
| `--wl-chip-height` / `--wl-chip-gap` / `--wl-chip-radius` | `24px` / `6px` / `12px` (collapsed Details summary bar) |
| `--wl-chip-pad` / `--wl-chip-pad-avatar` / `--wl-chip-icon-gap` | `0 8px 0 6px` / `0 8px 0 4px` / `4px` |
| `--wl-chip-icon-size` / `--wl-chip-avatar-size` / `--wl-chip-max-width` | `12px` / `16px` / `180px` |
| `--wl-activity-row-height` / `--wl-activity-row-pad-y` / `--wl-activity-rail-width` | `30px` / `6px` / `20px` (Task Drawer Activity Log) |
| `--wl-activity-avatar-size` / `--wl-activity-avatar-size-inline` / `--wl-activity-dot-size` / `--wl-activity-gap` | `18px` / `14px` / `8px` / `8px` |
| `--wl-activity-time` / `-rail` / `-add` / `-remove` / `-dot-ring` | themed (see file): muted timestamp (4.76:1 light), connector line, add and remove glyphs, dot ring |
| `--wl-chip-bg` / `-bg-hover` / `-bg-open` / `-border` / `-border-hover` / `-border-open` | themed (see file) |
| `--wl-text-meta` / `--wl-success-glyph` / `--wl-danger-text` | themed (see file): muted metadata text, resolved check glyph, error text |
| `--wl-switch-thumb` / `--wl-switch-thumb-shadow` | themed (see file): selected segment of the Visual / Markdown switch |
| Composer bar button / bar height / resting composer | `28px` / `37px` / `40px` (buttons `--wl-touch-min-height` on coarse pointers) |
| Comment thread check | `28px` box, `18px` glyph |

Shared classes: `.wl-nav-item` (sidebar rows), `.wl-prop` (property control), `.wl-subtask-row` (sub-task row),
`.wl-details-*` / `.wl-chip*` (Task Drawer Details toggle and summary chip bar, `styles/task-details-summary.css`),
`.wl-activity*` (Task Drawer Activity Log, `styles/activity-log.css`).
Do not add hex/rgb literals or `transition: all` in components that use them.

**Task Drawer Details (TAS-19).** Details is collapsed by default on every task open (the expanded state is
per task and not persisted) and shows chips of non-default fields only, on the same row as the "Details" heading:
24px chips, 6px gap, left-aligned, fixed order Priority, Assignees, Labels, Phase, Due Date, Due Time, Time Estimation, Billable,
Recurring. Medium is the default priority (`DEFAULT_PRIORITY_VALUE`) and gets no chip. Every chip is the real
picker trigger, so one click opens its picker. The bar is the same mounted form as the expanded view, restyled
by `mode`, so there is a single set of pickers and handlers. Chips keep their full size; those that do not fit
beside the heading at the current drawer width wrap to the next line, aligned with the first chip. In the expanded view keys are left-aligned in one column and every value ends on one right axis.

**Task Drawer Activity Log (TAS-119).** Each entry is one 30px line (an `<ol>` of `<li>` rows, 6px vertical padding,
no gap): an 18px actor avatar in a 20px rail, then one inline text flow `Actor action value -> value · relative time`
(13px/18px; actor and values 500 `--wl-text`, action 400 `--wl-text-secondary`, arrow, `·` and time 12px
`--wl-activity-time`). A 1px `--wl-activity-rail` connector runs through the avatars, from the first to the
"created the task" row. Values are plain text with an 8px dot for status, priority, phase and label colors (no filled
tags); assignee and label rows get a `+` / `−` glyph whose `aria-label` is Added / Removed. Values keep the 28
character truncation with a tooltip (keyboard focusable when truncated); a long line wraps (up to 3 lines) and only
then grows the row. Time is a `<time dateTime>` with the full-date tooltip. The 90-day plan gate footer is one 28px row.
The trailing period after the attribute is no longer rendered.

## 3. Typography

- Primary typeface is Inter/system stack configured in theme.
- Maintain readable hierarchy:
  - Page title: `20-28px`
  - Section title: `16-20px`
  - Body text: `13-15px` (dense controls — sidebar rows, task properties, sub-task titles — use `13px/500`, line-height `16px`)
  - Meta/helper text: `12-13px`
- Avoid ultra-light weights for core information.
- Keep line-length practical for data-heavy screens.

## 4. Layout and Spacing

- Use existing layout shells and Ant Design layout primitives (`Layout`, `Row`, `Col`, `Flex`, `Space`).
- Follow an 8px rhythm where practical (`4/8/12/16/24/32`).
- Prefer consistent gutter/padding values within a screen.
- Keep table/filter/action bars sticky only when it solves a real navigation problem.

## 5. Component Rules

### Forms
- Use Ant Design `Form` validation patterns.
- Show validation feedback near the field and keep error copy actionable.
- Required fields must be clearly indicated.
- For date-time ranges (e.g., time logging), provide explicit Start Date and End Date alongside Start Time and End Time to support overnight sessions spanning midnight without forcing multi-entry workarounds.

### Tables and Lists
- Optimize for scanning:
  - stable column alignment
  - predictable action locations
  - restrained row hover/focus styles
- Row actions should not jump layout when revealed.
- For large data sets, use pagination or virtualization patterns already present in the repo.

### Buttons and Actions
- One clear primary action per section/modal.
- Avoid multiple high-emphasis buttons in the same action group.
- Destructive actions require confirmation.

### Empty, Loading, Error States
- Every async screen must define all three states.
- Empty states should explain next action.
- Error states should provide recovery action (retry/back/contact).

## 6. Responsive Behavior

- Must support desktop, tablet, and mobile breakpoints.
- On narrower screens:
  - collapse non-critical columns/content
  - keep primary actions reachable
  - avoid horizontal scrolling unless data-table context requires it
- Validate modal/drawer behavior for small screens.

## 7. Accessibility

- Ensure keyboard navigation for interactive controls.
- Preserve visible focus states; do not remove focus outline without replacement.
- Use semantic controls and ARIA attributes when semantics are not implicit.
- Maintain adequate text/background contrast in both themes.
- Icon-only buttons require accessible labels/tooltips.

## 8. Motion and Feedback

- Keep motion subtle and functional (`150-300ms` for most transitions).
- Prefer opacity/transform transitions over expensive layout-affecting animation.
- Use progress indicators for operations above ~300ms.
- Do not animate large surfaces unnecessarily in data-dense workflows.

## 9. Localization Rules (Mandatory)

- No hardcoded user-facing text in JSX/TSX.
- Use i18next for all labels, buttons, placeholders, messages, and headings.
- Always include `defaultValue` in translation calls.
- Use interpolation/pluralization features for dynamic content.

## 10. Implementation Do/Don't

### Do
- Reuse existing components/patterns before introducing new ones.
- Use token-based colors and spacing.
- Test in both themes and at multiple viewport sizes.
- Keep UX consistent between `worklenz-frontend` and `worklenz-client-portal` where behavior overlaps.

### Don't
- Introduce theme-breaking hardcoded colors.
- Add new visual patterns for common controls without a product-level reason.
- Ship UI that only looks correct in one theme.
- Merge features with missing loading/error/empty states.

## 11. PR Checklist for UI Changes

- [ ] Works in light theme
- [ ] Works in dark theme
- [ ] Uses i18n (no hardcoded strings)
- [ ] Uses Ant Design patterns and tokens
- [ ] Keyboard and focus behavior verified
- [ ] Responsive behavior verified
- [ ] Loading, empty, and error states covered
- [ ] No obvious layout shift or performance regressions

**Browser layout check (TAS-25).** `worklenz-frontend/e2e/details-layout.mjs` drives the real Details
components in headless Chromium (harness: `e2e/details-harness.html`). Run `npx vite --port 5199 --host 127.0.0.1`
and `npm run test:e2e-layout` (set `CHROMIUM_PATH` if Chromium is not at `/usr/bin/chromium`). It sweeps 1280px down to
320px (chips beside the heading, wrap only when needed, no overlap), measures the expanded right axis at 1280/720/360/320px (limit 0.5px),
checks estimation digits, Tab reach and the 2px token focus ring of the chips, Esc on the assignees popup and focus
fallback when the last label is removed.
