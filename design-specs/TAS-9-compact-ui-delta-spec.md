# TAS-9 — Component delta spec: compact sidebar, single-line task properties, calm sub-task list

Parent: TAS-8 · Author: AI Designer · Method: `ui-component-benchmark` (Hallmark Floor / Reflex / Finish)
Scope: `worklenz-frontend` (client-portal reuses the shared rail; no separate change needed).

> **How "Current" was measured.** Values are derived from the source (inline styles, CSS, AntD token overrides in
> `config/theme.config.ts` where `controlHeight` = 36, `fontSize` = 14 default, `Menu.itemMarginBlock` = 4).
> Heights marked `≈` are computed from padding + line-height. The Tester must confirm in DevTools (see §8).
> Contrast ratios in §3 were computed (WCAG 2.x) against the stated backgrounds.

> **Surface note.** There is **no separate task detail page**. `/worklenz/tasks/:taskId` (`TaskShortLinkRedirect`) and
> `?task=<id>` both open the same `TaskDrawer`, and `TaskDetailsForm` / `SubTaskTable` have a single host
> (`task-drawer-info-tab.tsx`). One implementation therefore covers "drawer" and "detail page". The Finance task drawer
> (`main-routes.tsx` ~L188/293) reuses the same component.

---

## 1. Decisions the Coder should not re-open

1. **Sidebar becomes a horizontal-row list, not a 64px icon-over-label rail.** A 28px row with icon + 13px label needs width.
   Expanded width 216px, collapsed 52px (icon-only, tooltip on hover/focus). All hosts read the width from the constants
   file, so this is one-place.
2. **One shared class set, not seven bespoke ones.** `.wl-nav-item` (sidebar), `.wl-prop` (property control), `.wl-subtask-row`
   (sub-task row). Every sidebar in the app adopts `.wl-nav-item`.
3. **Tokens are CSS custom properties** in one new file `src/styles/design-tokens.css` (light in `:root`, dark in
   `html.dark, html[data-theme="dark"]`, same selector pairing the existing `--tl-*` tokens use). AntD component tokens
   (Menu / Select) live in `config/theme.config.ts` and read the same numbers from exported constants.
4. **Status / priority / phase "pills" are removed from sub-task rows**; colour survives only as a 14px status icon and, for
   High/Critical, a 14px priority glyph. Phase moves into the title tooltip (see §6).
5. **Hover-only actions must also reveal on `:focus-within` / `:focus-visible`** (currently they do not — keyboard users cannot
   see edit/delete).

---

## 2. Gate map (what each rule maps to)

| Gate | Rule | Applies to |
|---|---|---|
| **Floor** | All colours, font sizes, radii, spacing from `--wl-*` tokens; no new literals (kill `#ff4d4f`, `#d46b08`, `rgba(24,144,255,.15)`, `#e8e8e8` hexes in components) | all |
| **Floor** | No `transition: all` (found: `PlannerLeftSidebar.tsx` `BOTTOM_BTN`), no animating width/height except the existing rail width transition guarded by `prefers-reduced-motion` | all |
| **Floor** | `:focus-visible` ring on every interactive element (nav rows are `div role=button` with **no** ring today) | sidebar, props, sub-tasks |
| **Floor** | Long titles: `min-width:0` + ellipsis + full-title tooltip; no horizontal overflow (sub-task list currently forces a 588px min-width + scroll at ≤480px) | sub-tasks, sidebar, props |
| **Floor** | Wiring preserved (§7) | all |
| **Reflex (remove)** | 3px left active bar + icon glow `drop-shadow` + `!important` hover colour on rail | sidebar |
| **Reflex (remove)** | 38–48px chunky rows, 4px+ margins, 14px/uppercase-tracked headers with per-group underline | Settings, Admin Center, Project settings nav |
| **Reflex (remove)** | Filled/tinted AntD `Select` boxes (status radius-16 fill, priority tinted fill), dashed circular "+" buttons, filled `Tag` labels | properties |
| **Reflex (remove)** | Three filled `Tag` pills per sub-task row, always-visible drag handle, bordered AntD small buttons for edit/delete | sub-tasks |
| **Finish (target)** | Metrics in §3–§6 | all |

---

## 3. Tokens (new file `src/styles/design-tokens.css`)

### 3.1 Mode-agnostic (declare in `:root` only; dark inherits)

| Token | Value | Used by |
|---|---|---|
| `--wl-font-size-control` | `0.8125rem` (13px) | nav label, property value, sub-task title |
| `--wl-font-weight-control` | `500` | same |
| `--wl-line-height-control` | `16px` | same |
| `--wl-font-size-chip` | `0.75rem` (12px) | label chips, count badge, group label (`0.6875rem` via `--wl-font-size-group`) |
| `--wl-radius-control` | `8px` | nav row, property control, sub-task row hover |
| `--wl-radius-chip` | `6px` | label chip, icon buttons |
| `--wl-icon-size` / `--wl-icon-size-lg` | `14px` / `16px` | icons |
| `--wl-nav-item-height` | `28px` | |
| `--wl-nav-item-gap` | `1px` | vertical gap between rows |
| `--wl-nav-item-pad-start` / `-end` | `8px` / `9px` | → `padding: 0 9px 0 8px` |
| `--wl-nav-icon-gap` | `6px` | |
| `--wl-nav-width` / `--wl-nav-width-collapsed` | `216px` / `52px` | rail hosts |
| `--wl-prop-height` | `28px` | |
| `--wl-prop-pad-start` / `-end` | `6px` / `10px` | → `padding: 0 10px 0 6px` |
| `--wl-prop-icon-gap` | `6px` | |
| `--wl-prop-row-gap` | `4px` | between stacked properties |
| `--wl-prop-label-width` | `112px` | label column (was 120px / 25%) |
| `--wl-avatar-size-prop` / `--wl-avatar-size-row` | `14px` / `18px` | |
| `--wl-subtask-row-height` | `36px` | |
| `--wl-subtask-row-gap` | `0px` | |
| `--wl-subtask-icon-gap` | `8px` | status icon → title |
| `--wl-subtask-pad-x` | `8px` | |
| `--wl-subtask-actions-width` | `52px` | 2 × 24px icon buttons + 4px gap, always reserved (no layout jump) |
| `--wl-subtask-indent-step` | `16px` (`8px` ≤480px) | replaces existing `--subtask-indent-step` |
| `--wl-motion-fast` | `120ms` | background/opacity only; `0ms` under `prefers-reduced-motion: reduce` |
| `--wl-focus-ring-width` / `-offset` | `2px` / `1px` | |

### 3.2 Themed

| Token | Light | Dark | Contrast check |
|---|---|---|---|
| `--wl-fill-hover` | `rgba(0,0,0,.04)` | `rgba(255,255,255,.06)` | — |
| `--wl-fill-active` (pressed) | `rgba(0,0,0,.07)` | `rgba(255,255,255,.10)` | — |
| `--wl-fill-selected` | `rgba(24,144,255,.08)` | `rgba(23,125,220,.16)` | — |
| `--wl-text` | `rgba(0,0,0,.88)` | `rgba(255,255,255,.85)` | ≥ 12:1 |
| `--wl-text-secondary` (rest label) | `rgba(0,0,0,.65)` | `rgba(255,255,255,.65)` | 6.4:1 on hover fill (light) / 7.1:1 (dark) |
| `--wl-icon` (rest icon) | `rgba(0,0,0,.55)` | `rgba(255,255,255,.55)` | 4.7:1 / 6.2:1 (≥ 3:1 required) |
| `--wl-selected-text` | `#0958d9` | `#69b1ff` | 5.6:1 on selected fill / 6.9:1 |
| `--wl-focus-ring` | `#0958d9` | `#69b1ff` | ≥ 5:1 vs page bg |
| `--wl-chip-text` | `rgba(0,0,0,.88)` | `rgba(255,255,255,.85)` | chip fill is a 14% tint of label colour, text stays neutral |
| `--wl-rail-bg` | `#ffffff` | `#141414` | replaces `NAV_RAIL_BG_*` TS constants |
| `--wl-rail-divider` | `#e8e8e8` | `#303030` | replaces `NAV_RAIL_DIVIDER_*` |

Why not `colorPrimary` (`#1890ff`) for selected text: it is 2.97:1 on the selected fill (fails AA); dark `#177ddc` is 3.7:1 (fails).
Current rail label/icon `rgba(0,0,0,.45)` at 11px is 3.36:1 (fails AA for text).

### 3.3 `config/theme.config.ts` additions (AntD tokens, both modes read the numbers above)
Do **not** change the global `Menu` block (it also drives the top navbar). Export `getSidebarMenuTheme(mode)` and wrap only
`AdminCenterSidebar` and `ProjectSettingsNav` in it:
`Menu: { itemHeight: 28, itemMarginBlock: 1, itemMarginInline: 0, itemPaddingInline: 8, itemBorderRadius: 8, fontSize: 13, iconSize: 14, collapsedIconSize: 14, iconMarginInlineEnd: 6, itemHoverBg: <fill-hover>, itemSelectedBg: <fill-selected>, itemSelectedColor: <selected-text>, itemActiveBg: <fill-active>, groupTitleFontSize: 11 }`.
Export `getPropertyControlTheme(mode)` for the details `ConfigProvider` (`Select: { controlHeight: 28, fontSize: 13, borderRadius: 8, paddingSM: 6 }`, `Form: { itemMarginBottom: 4, verticalLabelPadding: 0 }`).
Update `DESIGN.md` §2–§4: add "Density tokens" (the §3.1 table), change "radius 6 controls" → "8 for sidebar/property/row hover, 6 for chips", Body `13px/500` for dense controls.

---

## 4. Sidebar (all menus)

### 4.1 Shared row metrics — `.wl-nav-item` (`src/styles/sidebar-nav.css`, new)

| Metric | Current | Target | Gate |
|---|---|---|---|
| Layout | vertical stack: 24px icon over 11px label, centered (`NavRailItem.tsx`) | `display:flex; align-items:center`, icon left, label right | Reflex |
| Row height | `≈52px` (6+24+3+13+6), 65px if label wraps (`white-space: pre-line`) | `28px` (`height`, not min-height), label `white-space:nowrap; overflow:hidden; text-overflow:ellipsis` | Finish |
| Row gap | `12px` (`RAIL_ITEM_GAP`) | `1px` (`gap`), group separator `8px 8px 4px` | Finish |
| Padding | `6px 4px` (collapsed `3px 2px`) | `0 9px 0 8px` (collapsed: `0`, centered) | Finish |
| Icon | 24px, `.45` alpha colour, glow `drop-shadow` on hover | `14px`, `--wl-icon`; glow removed | Reflex/Finish |
| Icon→label gap | `3px` (vertical) | `6px` | Finish |
| Label | `11px`, weight 500 (600 active), lh 1.2, centered | `0.8125rem`, weight **500 always**, lh `16px`, left, `--wl-text-secondary` | Finish |
| Radius | none (3px left border) | `8px` | Finish |
| Rest background | transparent | transparent | — |
| Hover | icon+label turn primary with `!important` + glow | `background: var(--wl-fill-hover)`, label `--wl-text`; no colour jump | Reflex |
| Active (pressed) | — | `--wl-fill-active` | Finish |
| Selected (`aria-current="page"`) | 3px primary left border, primary icon | `--wl-fill-selected`, label+icon `--wl-selected-text`; **no left bar** | Reflex |
| Focus | none (div role=button) | `:focus-visible { outline: var(--wl-focus-ring-width) solid var(--wl-focus-ring); outline-offset: calc(var(--wl-focus-ring-width) * -1) }` | Floor |
| Transition | colour/filter 180ms | `background-color, color` `var(--wl-motion-fast)` only; none under reduced-motion | Floor |
| Width | 64 expanded / 56 collapsed | `216` / `52` | Finish |
| Pin affordance | absolute top-left 16px, 10px icon | right-aligned trailing 20×20 icon button, visible on hover/`:focus-within`/pinned/selected; row reserves its width only when visible via `margin-inline-start:auto` (no text shift) | Finish |
| Reorder handle | hidden keyboard-only absolute bottom-right | keep keyboard-only, same behaviour, trailing slot | wiring |
| Unread badge | absolute top-right 15px red `#ff4d4f` | inline trailing count, `min-width:16px; height:16px; radius:8px`, `--wl-text` on `--wl-fill-active`; (urgent unread may keep `colorError` token — no literal) | Reflex |
| `Soon` / `NEW` tag | absolute 8px literal-colour tags | inline trailing text `0.6875rem`, `--wl-text-secondary`; `NEW` uses `--wl-selected-text`; no filled background | Reflex |
| Group label | 10px uppercase +letter-spacing, divider line | `0.6875rem`/600 uppercase `0.04em`, `--wl-text-secondary`, margin `12px 8px 4px`, **no divider** (collapsed: 1px `--wl-rail-divider` between groups) | Finish |

Collapsed state: row is `height 28px`, icon centered, label hidden, `Tooltip` (existing) is the label.

### 4.2 Per-surface deltas

| Surface (file) | Current (measured from source) | Target / change |
|---|---|---|
| **Main rail** — Home, Planner, Reporting, Client Portal, Projects, Team Lead Reports, Finance: `components/nav-rail/NavRailItem.tsx`, `NavRail.tsx`, `nav-rail.css`, `nav-rail-constants.ts`; hosts `layouts/SimpleRailLayout.tsx`, `layouts/client-portal-layout.tsx`, `pages/home/home-left-sidebar/HomeLeftSidebar.tsx`, `features/schedule/PlannerLeftSidebar.tsx` | see §4.1 | Rewrite item markup per §4.1; replace `NAV_RAIL_BG_*`/`DIVIDER_*` TS hexes with `var(--wl-rail-bg)` / `var(--wl-rail-divider)`; widths → `--wl-nav-width*` (read via the TS constants `216/52` for the JS margin math); collapse toggle button → 28×28 ghost, 16px icon, same row rhythm |
| **Settings** — `pages/settings/sidebar/settings-sidebar.tsx` | `Link` rows `padding 8px 12px`, `≈38px` tall, text 14px/400 (600 active), `gap 4` between rows, 3px left border, AntD `Collapse ghost` with group header 12px/600 uppercase `0.08em` + `border-bottom` per group, `Input` 36px | Rows use `.wl-nav-item` on the `Link` (keep `aria-current`); danger rows use `colorError` token for icon+label (no literal); group header `.wl-nav-group-label`, remove per-group `border-bottom`; search `Input` height 28px, 13px; `Flex gap` 16 → 8 |
| **Admin Center** — `pages/admin-center/sidebar/sidebar.tsx` + `sidebar.css` | AntD vertical `Menu`, default item 40px, `itemMarginBlock 4` (pitch 48px), 14px, radius 12, hover colour `skyBlue` literal, trailing `RightOutlined` 12px bold on every row | `<Menu>` wrapped in `getSidebarMenuTheme`; make the whole row the link (currently only the text is the `Link`); drop chevron; delete `.admin-center-sidebar-button`; delete `skyBlue` hover override |
| **Reporting / Analytics** — `pages/reporting/sidebar/reporting-sider.tsx`, `components/reporting/analytics/AnalyticsSidebar.tsx`, `analytics-sidebar.css` | `.analytics-sider` 248px/64px collapsed; link `padding 7px 12px`, `≈34px`, 13.5px, gap 8, radius 6, 3px left border; group gap 2; literal `#faad14` crown, `#141414`/`#fafafa` bg; `--analytics-sider-*` vars with hardcoded rgba | Replace `.analytics-sider-link` with `.wl-nav-item`; delete `border-left`/`box-shadow inset` active bar; map `--analytics-sider-*` to `--wl-*`; width → `--wl-nav-width`/`-collapsed`; crown uses `colorWarning` token via CSS var; keep locked/disabled/coming-soon states (opacity `.55` → token) |
| **Planner bottom actions** — `features/schedule/PlannerLeftSidebar.tsx` | `BOTTOM_BTN` vertical stack, 16px icons, 9px labels, radius 7, `transition: all .15s` (Floor violation), gradient red upgrade button, popover rows `8px 12px` 13px | `BOTTOM_BTN` → `.wl-nav-item` rows (Settings, Mobile); popover rows 28px `.wl-nav-item`; upgrade button: flat, `colorError`-tint token, 28px, no gradient, no emoji ⚡ (use icon) |
| **Project settings nav** — `components/projects/project-settings-modal/components/ProjectSettingsNav.tsx` | 232px nav, AntD inline `Menu` (item 40px, pitch 48px), `colorFillQuaternary` bg | Wrap `Menu` in `getSidebarMenuTheme`; group titles via `groupTitleFontSize`; width 232 → `200px`; keep sticky + `aria-label` |
| **Client portal drawer** — `pages/client-portal/sidebar/client-portal-sidebar.tsx` | mobile `Drawer` 280px hosting NavRail | No metric change; verify rows render at 28px inside the drawer and touch target (see §8 note) |

> Touch note: 28px rows are below the 44px coarse-pointer guideline. Add `@media (pointer: coarse) { .wl-nav-item, .wl-prop, .wl-subtask-row { min-height: 40px } }` (token `--wl-touch-min-height: 40px`). Desktop metrics are unchanged.

---

## 5. Task properties (drawer = detail page)

Files: `task-details-form.tsx`, `task-drawer-status-dropdown/*`, `details/task-drawer-priority-selector/*`,
`details/task-drawer-assignee-selector/*`, `details/task-drawer-labels/*`, `details/task-drawer-phase-selector/*`,
`details/task-drawer-epic-selector/*`, `…release-selector/*`, `…story-points/*`, `…blocked/*`, `…due-date/*`,
`…estimation/*`, `components/avatars/avatars.tsx`; new `src/styles/task-properties.css`.

### 5.1 Row layout

| Metric | Current | Target | Gate |
|---|---|---|---|
| Form | AntD `Form layout=horizontal`; software variant `labelCol 120px`, `itemMarginBottom 10`; standard variant `labelCol span 6` (25%), `itemMarginBottom 8` | `.wl-prop-row { display:flex; align-items:center; min-height:28px }`, label `width: var(--wl-prop-label-width)`, `flex-shrink:0`, 13px/400 `--wl-text-secondary`, `white-space:nowrap; overflow:hidden; text-overflow:ellipsis`; vertical gap `4px` (`itemMarginBottom: 4`). Row pitch 32px (was 44–46px) | Finish |
| Control wrapper | block; wraps (labels `flex-wrap`) | `.wl-prop { display:inline-flex; align-items:center; white-space:nowrap; min-width:0; max-width:100% }` | Finish |
| Keep one Form | — | Keep AntD `Form`/`Form.Item` for `form.setFieldsValue`, `disabled={isReadOnly}`, validation; only restyle via ConfigProvider + `.wl-prop` | wiring |

### 5.2 Control (`.wl-prop`) — applies to Status, Priority, Assignee, Labels, Phase, Epic, Release, Due date, Story points, Blocked

| Metric | Current | Target | Gate |
|---|---|---|---|
| Height | AntD `controlHeight` 36px | `28px` | Finish |
| Padding | AntD select `0 11px` | `0 10px 0 6px` | Finish |
| Icon→text gap | none / 8px | `6px`; icon `14–16px` | Finish |
| Font | 14px/400 (status 13px) | `0.8125rem` / 500 | Finish |
| Border | AntD bordered (priority, phase, epic) or filled (status) | `border: 0` (`variant="borderless"`), `background: transparent` | Reflex |
| Hover | AntD border colour change | `background: var(--wl-fill-hover)`; open/active `--wl-fill-active` | Finish |
| Radius | status 16px, priority 6px | `var(--wl-radius-control)` 8px | Finish |
| Focus | AntD default | `:focus-visible` / `.ant-select-focused` ring per §3 | Floor |
| Empty value | placeholder 14px | placeholder `--wl-text-secondary`, 13px/500, plus-icon prefix (e.g. "Set phase") | Finish |
| Arrow | always visible | hidden at rest, visible on hover/focus/open (`suffixIcon` keep mounted → no layout shift; reserve via `padding-inline-end`) | Finish |

### 5.3 Per-property

| Property | Current | Target |
|---|---|---|
| **Status** (`task-drawer-status-dropdown.tsx` + `.css`) | Select `borderless` but with filled bg `resolvedStatusBackground`, radius 16, `minWidth 90 / maxWidth 160`, text colour via `getContrastColor`; CSS `.task-drawer-status-select` forces bg/fg with `!important` | Ghost `.wl-prop`: 14px status icon (same glyph set as sub-task row §6, colour = status colour from data, via inline `color` only) + name `--wl-text` ellipsis, `max-width: 200px`. Remove `getContrastColor` background, the `!important` rules, `--task-drawer-status-bg/fg` vars. Dropdown option rows: 28px, icon + name |
| **Priority** (`task-drawer-priority-selector.tsx` + `priority-dropdown.css`) | Select with `backgroundColor: color_code + ALPHA_CHANNEL` (dark: `color_code_dark` solid), `.priority-selector-tinted` radius 6 + `overflow:hidden` | Ghost `.wl-prop`: 14px priority glyph (existing Minus/Pause/DoubleLeft/Exclamation set, colour from data) + name. Remove tinted background and the `.priority-selector-tinted` clip hack. Options keep glyph + name (28px rows) |
| **Assignee** (`task-details-form.tsx` `assigneeField`, `task-drawer-assignee-selector.tsx`, `avatars.tsx`) | `<Avatars>` 28px (hardcoded `size={28}`), dashed circular `+` Button 24px with 22px icon, "Unassigned" secondary text (software only) | `Avatars` gets a `size` prop (default **28** → no regression elsewhere); here `size={14}`, overlap `-4px`, max 3 then `+N` 14px. Whole group is one 28px ghost `.wl-prop` that opens the **same** members dropdown (trigger moves from the dashed "+" to the whole control; keep `disabled={!canCreateTask}` and `display:none` rule). Empty: 14px dashed-outline avatar placeholder icon + "Unassigned" text |
| **Labels** (`task-drawer-labels.tsx`) | Filled AntD `Tag` colour = label colour, `18px` high, 11px, `flex-wrap`, `marginBottom 4`, gap 8, `closable`; dashed small "+" Button | Single line: `flex-wrap: nowrap; overflow:hidden; min-width:0`. Chip: height `20px`, padding `0 6px`, radius `--wl-radius-chip`, 12px/500 `--wl-chip-text`, bg `color-mix(in srgb, <label colour> 14%, transparent)`, 8px leading dot in full label colour; close `×` revealed on chip hover/`:focus-within` (keep `closable` + `onClose`). Show first **3** chips + `+N` chip (Tooltip lists the rest); all remain removable from the existing dropdown (checked list). The "+" becomes a 28px ghost `.wl-prop` icon button (14px `PlusOutlined`) with `aria-label` kept. **No contrast-text-on-solid-fill** (`getContrastColor` no longer needed here) |
| **Phase / Epic / Release** | bordered Select 36px | ghost `.wl-prop` per §5.2 |
| **Due date / estimation / story points / blocked / billable** | AntD DatePicker/Input bordered 36px | same height/padding/border rules (`variant="borderless"`); no functional change |

---

## 6. Sub-task list (drawer = detail page)

Files: `components/task-drawer/shared/info-tab/subtask-table.tsx`, `subtask-table.css` (→ `.wl-subtask-*`), `components/avatars/avatars.tsx`.
Backend (optional, additive): `worklenz-backend/src/controllers/sub-tasks-controller.ts` — add `tsc.is_todo/is_doing/is_done` as `status_category`
to the `getByTaskId` SELECT and `ISubTask.status_category?: 'todo'|'doing'|'done'|'cancelled'`. **Fallback with no backend change:** `completed_at` present ⇒ done icon, else ring.

| Metric | Current | Target | Gate |
|---|---|---|---|
| Row height | `minHeight 36`, padding `4px 6px` (rows grow with 22px tags) | `height: 36px` (`min-height` only for coarse pointer) | Finish |
| Row gap | `gap: 2px` on list (pitch 38px) | `0` | Finish |
| Row bg rest / hover | transparent; hover `rgba(0,0,0,.04)` radius **4px**; dark rule uses `:global(.dark)` in a plain `.css` file — **invalid selector, dark hover never applies** | transparent; hover/`:focus-within` `var(--wl-fill-hover)`, radius `8px`, works in dark via tokens | Floor/Finish |
| Zebra / dividers | none (keep) | none | — |
| Grid | `24px 1fr 56px 68px 56px 44px 56px` + `gap 6px`; `min-width: 588px` + horizontal scroll + fade overlay at ≤480px | `16px 16px 14px minmax(0,1fr) auto 14px 18px var(--wl-subtask-actions-width)` with `column-gap` 8px between status icon and title, 6px elsewhere. **No min-width, no horizontal scroll**; remove `.has-right-overflow` fade, `hasRightScrollOverflow` state and `--subtask-row-min-width/--subtask-name-min` | Floor |
| Drag handle | always visible, 16px, `text-gray-400` | column reserved; `opacity:0` at rest → `1` on row hover / `:focus-within`; always `1` under `@media (hover:none)`; keyboard focusable keeps dnd-kit `attributes`/`listeners` | Finish |
| Expand toggle | 16px button, 10px chevron, has ring | unchanged markup; chevron 10px; ring → `--wl-focus-ring` | wiring |
| Status | filled AntD `Tag` (≈22px high, colour from data), name text | 14px icon, 8px gap to title: **todo** = 1.5px ring, **doing** = ring + half fill, **done** = filled disc + check; stroke/fill colour = status colour (`status_color`/`_dark`, `.slice(0,7)`), `aria-label` = status name, `Tooltip` = status name. Icon is a `<span role="img">` (not button) — status change stays in the drawer's Status property | Reflex/Finish |
| Title | 13px/400 ellipsis + Tooltip | 13px / **500**, `min-width:0`, ellipsis, Tooltip keeps full title; when `phase_name` exists, tooltip body adds a second line `Phase: <name>` | Finish |
| Priority | filled `Tag` column 56px | removed as column. Only High/Critical show a 14px glyph (same glyph set as the property) left of the avatar; `aria-label` + Tooltip = priority name. Medium/Low render nothing | Reflex |
| Phase | filled `Tag` column 68px (grey `-` tag when empty) | removed (tooltip only) | Reflex |
| Count badge | 11px filled badge | keep, 12px chip: `--wl-text-secondary` on `--wl-fill-hover`, radius 6 | Finish |
| Assignee | 28px avatars ×2 in 44px col, centered | `18px` circular avatar(s), `Avatars size={18}`, max 2 + `+N` (18px), right-aligned, click stop-propagation preserved | Finish |
| Actions | 2 bordered AntD small Buttons (24px), `opacity:0`, revealed on **hover only** | 24×24 ghost icon buttons, 14px icons (`EditOutlined`, `DeleteOutlined`), radius 6, transparent rest, `--wl-fill-hover` hover; revealed on row hover **and** `:focus-within`; space always reserved (`--wl-subtask-actions-width`); delete keeps `Popconfirm` | Floor |
| Transition | `opacity .2s`, `background .15s` | `opacity`, `background-color` `var(--wl-motion-fast)`; `none` under reduced-motion | Floor |
| DragOverlay | grid `32px 1fr 80px …`, border + shadow, radius 4 | same row component (visual match): 36px, radius 8, `--wl-fill-active` bg, existing elevation token (`token.boxShadowSecondary`) | Finish |
| "+ Add new sub task" | text Button, `skyBlue` literal colour | 28px ghost `.wl-prop` row aligned with the title column: 14px plus icon + text `--wl-text-secondary`; hover `--wl-fill-hover`; disabled `opacity:.4` kept | Reflex |
| Inline input | height 38px, no border | height 36px (matches row), 13px/500, no border, same left offset as title | Finish |
| Loading / error rows | padding `6px 8px 6px calc(...)`, 12px | height 28px, same indent; keep `role=status` / `role=alert` + retry `Button` | wiring |

---

## 7. Wiring-preservation checklist (Coder must tick every box)

**Sidebar**
- [ ] Click/Enter/Space navigates (`handleSelect`/`handleKeyDown`); `soon` rows non-clickable, `aria-disabled`, `tabIndex -1`; `soonClickable` honoured
- [ ] Pin/unpin: click + Enter/Space, `stopPropagation`, `onPointerDown` stopped (does not start a drag), aria-labels unchanged
- [ ] dnd-kit `useSortable` (pointer drag on the row, keyboard reorder button with `reorderLabel`, `restrictToVerticalAxis`, `lockedOrder` items)
- [ ] Tooltip (right, 0.3s) — mandatory in collapsed state; unread badge; `newUntil` NEW tag; group labels; collapse toggle + persistence (`useNavPreferences`)
- [ ] `.nav-rail-width-transition` kept, `prefers-reduced-motion` → `transition:none`; all hosts' `margin-left`/width math still reads the constants
- [ ] Settings: search + diacritic-insensitive filter, group expand/collapse logic, danger-zone styling, `aria-current`
- [ ] Admin Center: role-based `menuItems` filter, `selectedKeys`; Reporting: locked/disabled/coming-soon, crown, `ReportingModePaddle`, narrow-viewport behaviour
- [ ] Planner: help popover (docs/email/live chat), theme toggle, settings popover, Mobile modal, upgrade button; Project settings: `onSelect`, mobile horizontal nav
- [ ] Client-portal mobile `Drawer`; i18n keys/`defaultValue` untouched; no hardcoded strings (e.g. "Settings", "Mobile", "Soon", "Pinned" in `PlannerLeftSidebar`/`NavRailItem` should be moved to i18n while touched)

**Properties**
- [ ] Status → `handleStatusChange` (socket), `disabled` for guest; Priority → `TASK_PRIORITY_CHANGE`
- [ ] Assignee dropdown: search focus on open, checkbox toggles, pending-invitation rows disabled, `canCreateTask` gating, `Avatars` tooltips
- [ ] Labels: dropdown search, Enter-to-create, toggle via checkbox, remove via chip close, `isGuest`/`isReadOnly`
- [ ] Phase/Epic/Release/Story points/Blocked/Due/Estimation handlers; `Form disabled={isReadOnly}`; `form.setFieldsValue` reset on task change (only when id changes)
- [ ] Keyboard: Tab order per row, Select opens with Enter/Space/ArrowDown, Esc closes; every `data-*` hook used by tests/e2e kept

**Sub-tasks**
- [ ] Row click → `onEdit(id)` (disabled for guest); handle/avatars/actions `stopPropagation`
- [ ] dnd-kit sorting (nested + guest disabled), `DragOverlay`, `handleDragEnd`
- [ ] Expand button: `aria-label`, `aria-expanded`, lazy load, loading `role=status`, error `role=alert` + retry
- [ ] Delete `Popconfirm` (i18n text, Yes/No); edit/delete hidden for guest
- [ ] Add-sub-task input: Enter + blur create, `canCreateTask` gating, max-depth hint, `data-drawer-subtasks-section`, `data-drawer-subtask-id/-depth/-expand/-assignees`, `data-drawer-max-depth-hint`
- [ ] `:focus-visible` rings and `prefers-reduced-motion` for everything touched
- [ ] Update tests that assert on old markup: `subtask-table.test.tsx`, `task-drawer-info-tab.test.tsx`, `TaskDrawerStatusDropdown.test.tsx`, `trial-sidebars.test.tsx`, `sticky-task-name.test.tsx` (if affected)

---

## 8. Verification checklist (Reviewer / Tester)

Run each in **light and dark**, at 1440px, 1024px and 390px. Attach screenshots to the PR.

1. **Sidebar, every host** (Home, Planner, Reporting, Analytics, Projects, Team Lead Reports, Finance, Client Portal, Settings, Admin Center, Project-settings modal):
   - DevTools computed: row `height: 28px`; consecutive rows `margin/gap` = `1px`; `padding: 0 9px 0 8px`; `border-radius: 8px`; `font-size: 13px; font-weight: 500; line-height: 16px`; icon `14px`; icon↔label `6px`; resting `background-color: rgba(0,0,0,0)`
   - Hover, active (mouse down), selected, `Tab` focus ring visible, disabled/`Soon`, locked states
   - Collapsed rail: icons centered, tooltip shows on hover **and** keyboard focus; width 52px; no content jump when toggling
   - Long label (40+ chars, e.g. German/Polish locale) truncates with ellipsis, no horizontal scrollbar
   - Pin, reorder (mouse + keyboard), unread badge, NEW tag still work
2. **Properties** (open a task via drawer **and** via `/worklenz/tasks/<id>` short link — must look identical):
   - Computed: control `display:inline-flex`, `white-space:nowrap`, `height:28px`, `padding:0 10px 0 6px`, gap `6px`, rows `4px` apart, `13px/500`, avatars 14px, resting `background transparent`, `border-width 0`
   - No filled/bordered boxes at rest; hover fill appears; dropdown opens/selects and persists via socket (reload to verify)
   - Long status/phase/label names truncate; 8 labels render on one line with `+N`; zero horizontal scroll in the drawer
   - Guest / read-only: controls disabled (no hover fill), software and standard project variants both checked
3. **Sub-tasks** (0, 1, 12 sub-tasks; one 120-char title; nested level 2/3; guest user):
   - Computed: row `36px` tall, `0` gap, transparent at rest, `8px` radius on hover, no dividers/zebra, status icon `14px` + `8px` gap, title `13px/500`, avatar `18px` round at the right edge
   - No priority/status/phase pills; High/Critical glyph present; tooltip shows phase
   - Edit/delete appear on hover **and** on keyboard focus (Tab into row) — no layout shift when they appear
   - Drag-reorder works (mouse + keyboard), expand/collapse nested, delete confirm, add new (Enter and blur), max-depth hint
   - At 390px: no horizontal scroll, title still readable
4. **Global**: `prefers-reduced-motion: reduce` → no transitions on touched elements; contrast (axe or manual) passes AA for rest/hover/selected text in both themes; keyboard-only pass through sidebar → properties → sub-tasks with a visible ring on every stop; zero missing controls vs. `main` (diff the list of interactive elements per surface); `grep` shows no new hex/rgb literals in touched components and no `transition: all`.
5. Run frontend unit tests for the touched folders and `tsc --noEmit`.

---

## 9. Risks / open points (default answers given — Coder proceeds unless told otherwise)

- **Width change (64→216px) reduces content width on small laptops.** Default: below 1100px viewport the rail starts collapsed (52px).
- **Phase and priority de-emphasised in sub-task rows.** Default as in §6; if product wants Phase visible, add a 4th optional 14px icon column, not a pill.
- **Label `+N` overflow is new behaviour** (labels were wrapping). Default: max 3 visible.
- **Backend `status_category`** is optional; ship the `completed_at` fallback first.
