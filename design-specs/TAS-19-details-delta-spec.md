# TAS-19 — Delta spec (addendum to TAS-9): Task Drawer **Details** block

Parent: TAS-8 · Reviews PR #50 (`feat/tas-10-compact-ui`) · Author: AI Designer · Method: `ui-component-benchmark` (Floor / Reflex / Finish)
Scope: **Details block only** (`TaskDetailsForm` and its host in `task-drawer-info-tab.tsx`). Everything in TAS-9 §3 tokens and §5 `.wl-prop` stays; this document only changes what is listed here.
Previews (all under `design-specs/assets/TAS-19/`, generator in `src/`): `before-after-{light,dark}.png`, `states-{light,dark}.png`, `narrow-{light,dark}.png`, `edge-{light,dark}.png`, `palette-swatches.png`.

## 0. Decisions the Coder should not re-open

1. **No duplicate field instances.** The collapsed bar is **the same mounted `Form` and the same field components** as the expanded view, restyled by a mode class. There is no second set of pickers, so there is no second set of socket listeners, no controlled-`open` plumbing and no handler drift. A chip *is* the picker trigger, so one click opens the picker.
2. **`Details` leaves the AntD `Collapse`.** A header button cannot host interactive chips (nested interactive content inside `role=button` is invalid), and a collapsed `Collapse` panel hides its content. `details` becomes its own section rendered above the `Collapse`; `description`, `subTasks`, etc. stay in the `Collapse` untouched.
3. **Default = collapsed, every time a task opens. Not persisted.** Expanded state lives in component state keyed by task id: it survives re-renders and socket updates of the same task, and resets to collapsed when the task id changes or the drawer closes. Rationale: the goal is "Description and Sub Tasks visible immediately"; a remembered *expanded* state would silently undo that for the next task. (Follow-up if wanted: a per-user "remember my choice" setting; out of scope.)
4. **Notify and Task Key never get a chip.** They are not in the requested chip list; they appear only when expanded.
5. **Priority default = Medium** (`task_priorities.value = 1`, the DB/`FORM_INITIAL_VALUES` default). Only Low/High (any priority with `value !== 1`) gets a chip. It is one constant (`DEFAULT_PRIORITY_VALUE`) so product can flip it if Medium should also be shown.

## 1. Expanded layout — keys left, one right axis

### 1.1 Rule
Row = `[key column 112px][value column 1fr]`. Key column: left-aligned, 13px/400 `--wl-text-secondary`, nowrap + ellipsis + `title`. Value column: `display:flex; justify-content:flex-end; align-items:center; min-width:0`.
**The right axis = the right edge of the row content box.** Every value's *content* edge ends on it. Ghost controls keep their 10px end padding but **bleed it outside the axis** so text/glyphs land exactly on the axis and the hover fill extends into the section padding:

```css
.wl-task-details .ant-form-item-control-input-content { justify-content: flex-end; flex-wrap: wrap; row-gap: 4px; }
.wl-task-details .wl-prop { margin-inline-end: calc(-1 * var(--wl-prop-pad-end)); }          /* -10px */
.wl-task-details .wl-prop.wl-prop-icon-button,
.wl-task-details .wl-prop.wl-prop-trigger:has(> .anticon:only-child) {
  margin-inline-end: calc((var(--wl-prop-height) - var(--wl-icon-size)) / -2);               /* glyph, not 28px box, on the axis */
}
```
Requires ≥10px section padding on the right (drawer body is 16px; keep ≥12px at ≤360px). Verify with `getBoundingClientRect()`: for every row, `(contentRight − valueRight) ≤ 0.5px` where `valueRight` is the right edge of the last text node/glyph/switch (see §10 check 2).

### 1.2 Per field type

| Field | Control | Right-aligned rule | Gate |
|---|---|---|---|
| Task Key | AntD `Tag` | `Tag` ends on the axis | Finish |
| Phase / Priority / Epic / Release (`Select`) | ghost `.wl-prop-select` | `width: fit-content` (already), `.ant-select-selection-item { text-align:end }`; arrow stays `opacity:0` at rest and is **absolutely positioned inside the bled 10px padding** (`inset-inline-end:-10px; width:8px`), so it never shifts the text off the axis. Remove the reserved `padding-inline-end` for the arrow | Finish |
| Due Date | `DatePicker` (end) + optional `DatePicker` (start) + "Show/Hide Start Date" link | Order becomes `[link] [start –] [end]`: **end date is last, on the axis**. Group wraps (`flex-wrap`), so at narrow widths the link wraps to its own line, still right-aligned. Picker inputs `text-align:end; width:12ch` | Finish |
| Due Time | `TimePicker` | input `text-align:end; width:6ch`; clear icon overlays the bleed padding (as the arrow) | Finish |
| Time Estimation | 2 × `InputNumber` | Group = `[2] h [30] m` (see below), `justify-content:flex-end`, no wrapping. Inputs `text-align:end; width:3ch`. **Replaces the "Hours"/"Minutes" sub-labels with `h` / `m` unit suffixes** (new i18n keys `hours-short`, `minutes-short`; inputs keep `aria-label` "Hours"/"Minutes"). This removes the ≤480px "stack label above controls" rule, so the row stays one line at 320px | Finish |
| Toggles (Billable, Recurring) | `Switch` | Switch ends on the axis (0 inset). Recurring: `[Configure] [Switch]` (link moves **left** of the switch; when `recurring` is false the link is not rendered, as today). Remove the inline `marginBottom:16` on the Recurring `Form.Item` (breaks the 4px pitch) | Finish |
| Labels | chips + "+" | `.wl-label-list { justify-content:flex-end; flex-wrap:nowrap }`; order `[chips…][+]`, "+" glyph on the axis. Keep first 3 chips + `+N` (TAS-9 §5.3) | Finish |
| Assignees | `Avatars` or "Unassigned" placeholder | whole control is already one ghost `.wl-prop`; right edge on the axis | Finish |
| Notify | `Avatars` + "+" | `[avatars][+]`, "+" on the axis | Finish |
| Progress / weight | `InputNumber` | like Time Estimation | Finish |

### 1.3 Narrow (≤480px, then ≤360px)
`--wl-prop-label-width`: 112px → **96px at ≤360px** (label truncates with `title`). Row stays one line for every field; only Due Date's link may wrap. Section padding ≥12px. No horizontal overflow at 320px (see `narrow-*.png`, third panel).

## 2. Collapsed summary bar

### 2.1 Metrics and tokens (add to `design-tokens.css`)

| Token | Value | Notes |
|---|---|---|
| `--wl-chip-height` | `24px` | bar height = chip height (no row growth) |
| `--wl-chip-gap` | `6px` | `column-gap` of the bar |
| `--wl-chip-radius` | `12px` | pill (height/2) |
| `--wl-chip-pad` | `0 8px 0 6px` (icon-leading) / `0 8px 0 4px` (avatar-leading) | |
| `--wl-chip-icon-gap` | `4px` | icon/avatar → text |
| `--wl-chip-icon-size` | `12px` (`14px` priority glyph keeps TAS-9 size) | |
| `--wl-chip-avatar-size` | `16px`, overlap `-4px` | |
| `--wl-chip-max-width` | `180px`; text parts `max-width:96px` (name/label) / `140px` (phase) | ellipsis + `title` |
| font | `--wl-font-size-chip` 12px / `--wl-font-weight-control` 500 / line-height 16px | |

| Token | Light | Dark | Notes |
|---|---|---|---|
| `--wl-chip-bg` | `rgba(0,0,0,.04)` | `rgba(255,255,255,.06)` | = `--wl-fill-hover` |
| `--wl-chip-bg-hover` | `rgba(0,0,0,.07)` | `rgba(255,255,255,.10)` | = `--wl-fill-active` |
| `--wl-chip-bg-open` | `rgba(24,144,255,.08)` | `rgba(23,125,220,.16)` | = `--wl-fill-selected` |
| `--wl-chip-border` | `rgba(0,0,0,.12)` | `rgba(255,255,255,.14)` | 1px, decorative (text identifies the control) |
| `--wl-chip-border-hover` | `rgba(0,0,0,.20)` | `rgba(255,255,255,.24)` | |
| `--wl-chip-border-open` | `#0958d9` | `#69b1ff` | = `--wl-selected-text` |
| text / icon | `--wl-chip-text` / `--wl-icon` | same tokens | existing |
| open text + icon | `--wl-selected-text` | | existing |
| focus ring | `--wl-focus-ring`, 2px, offset 1px | | existing |

Measured contrast (WCAG 2.x, composited over `#ffffff` / `#1f1f1f`, see `palette-swatches.png`): chip text 15.5:1 / 10.5:1; icon 4.7:1 / 5.3:1; muted text 6.7:1 / 6.8:1; open text on open fill 5.6:1 / 6.2:1; open border and focus ring 6.2:1 / 7.3:1. Rest border is 1.3:1 / 1.5:1 and is decorative only.

### 2.2 States (see `states-*.png`)
| State | Fill | Border | Text/icon |
|---|---|---|---|
| rest | `--wl-chip-bg` | `--wl-chip-border` | `--wl-chip-text` / `--wl-icon` |
| hover | `--wl-chip-bg-hover` | `--wl-chip-border-hover` | same |
| active (pressed) | `--wl-fill-active` | `--wl-chip-border-hover` | same; no transform |
| open (`aria-expanded=true` / `.ant-select-open` / `.ant-picker-focused`) | `--wl-chip-bg-open` | `--wl-chip-border-open` | `--wl-selected-text` |
| `:focus-visible` | unchanged | unchanged | 2px `--wl-focus-ring`, offset 1px, **not clipped** (see bar padding below) |
| read-only / guest | rest fill, no hover change | rest | `cursor:default`, text colour stays `--wl-chip-text` (override AntD disabled dimming — Floor contrast) |

Transitions: `background-color`, `border-color`, `color` only, `var(--wl-motion-fast)`; `0ms` under `prefers-reduced-motion`. No `transition: all`.

### 2.3 Bar container
`display:flex; flex-wrap:nowrap; align-items:center; gap:var(--wl-chip-gap); height:24px; min-width:0; overflow:hidden; padding:3px; margin:-3px -3px 6px` (3px padding/negative margin keeps the 2px+1px focus ring inside the clip box). Left-aligned. Rendered directly under the `Details` header. Chips `flex:0 1 auto; min-width:0`.

### 2.4 Non-default test, chip order, chip content
Order is fixed (requested order): **Priority → Assignees → Labels → Phase → Due Date → Due Time → Time Estimation → Billable → Recurring.** Implemented by CSS `order` on `[data-details-field]`; DOM order of the expanded form is unchanged.

| # | Field | Chip shown when ("non-default") | Chip content | Click / opens |
|---|---|---|---|---|
| 1 | Priority | `priority.value !== DEFAULT_PRIORITY_VALUE (1 = Medium)` | 14px `PriorityGlyph` + name | existing priority `Select` popup |
| 2 | Assignees | `assignee_names.length > 0` | 1 assignee: 16px avatar + name (max 96px). 2+: up to 3 overlapping 16px avatars, then `+N` (12px, `--wl-text-secondary`) | existing members dropdown (search input focused, as today) |
| 3 | Labels | `labels.length > 0` | **one** chip: 8px dot in label colour (first label) + first label name (max 96px) + `+N` when more than one; `title`/Tooltip lists all names | existing labels dropdown |
| 4 | Phase (Sprint in software) | `phase_id` truthy | `FlagOutlined` 12px + phase name (max 140px) | existing phase `Select` popup |
| 5 | Due Date | `end_date` valid. If `start_date` is set and shown: `Dec 20 – Dec 24` | `CalendarOutlined` + `MMM D` (current year) or `MMM D, YYYY` | end-date picker panel |
| 6 | Due Time | `due_time` truthy (independent of date) | `ClockCircleOutlined` + `HH:mm` | time picker panel |
| 7 | Time Estimation | `total_hours > 0 \|\| total_minutes > 0` | `FieldTimeOutlined` + `2 h 30 m`; zero parts hidden (`30 m`, `2 h`). The numbers are the real `InputNumber`s (borderless, `2ch`) | click/focus on a number edits in place (existing `onFocus`/`onBlur` handlers). No popup needed |
| 8 | Billable | `billable === true` | `DollarOutlined` + "Billable" | small popover holding the existing `Switch` (one click opens, second click toggles) — avoids the chip vanishing on an accidental click |
| 9 | Recurring | `schedule_id` truthy / `recurring === true` | `SyncOutlined` + "Recurring" | the existing recurring-config `Popover` (trigger becomes the chip) |

Never shown in the bar (hidden while collapsed, **still mounted**): "Select Phase", "End Date", "Set due time", empty Notify, Task Key, disabled toggles, Medium priority, empty assignees/labels, 0h 0m, plus Epic/Release/Story points/Blocked/Status (see §3.3). Non-default logic lives in one pure, unit-tested helper `getDetailsSummaryState(task)` → `{ priority, assignees, labels, phase, dueDate, dueTime, estimation, billable, recurring: boolean }`.

## 3. Interaction

### 3.1 Wiring
`TaskDetailsForm` gets `mode: 'summary' | 'expanded'` (prop) and a `TaskDetailsModeContext`. It always renders the same `Form` and fields. Each field is wrapped by a tiny `DetailsField` (`display: contents`) that stamps `data-details-field="<name>"` and `data-details-set="true|false"`. In summary mode:

```css
.wl-task-details--summary { display:flex; flex-wrap:nowrap; gap:var(--wl-chip-gap); height:var(--wl-chip-height); }
.wl-task-details--summary [data-details-set="false"] { display:none; }
.wl-task-details--summary .ant-form-item-label { display:none; }
```
Form-field components that need different markup read the mode from context: Labels (single merged chip), Billable (chip + popover), Recurring (chip trigger), Estimation (inline `2 h 30 m`), Due Date (range text, link hidden), Assignee (16px avatars). Everything else (Select, DatePicker, TimePicker) is CSS only. **All handlers, socket emits, Redux dispatches, `form.setFieldsValue`, `disabled={isReadOnly}` stay as they are.**

### 3.2 Opening a picker, focus and keyboard
| Aspect | Rule |
|---|---|
| Anchor | The chip itself (AntD default `bottomLeft`; popups portal to `body`, so the bar's `overflow:hidden` does not clip them). `popupMatchSelectWidth={false}` is already set |
| Mouse | One click opens the picker. No intermediate expand |
| Keyboard | Chips are real tab stops (`<button>`/combobox/input) in the visual order. `Enter` and `Space` open (native `button`; AntD `Select` already handles Enter/Space/ArrowDown). `Esc` closes and **returns focus to the chip** |
| Focus return | AntD `Select`/pickers do it natively. For the two `Dropdown`s (assignees, labels) add `onOpenChange(false)` → `triggerRef.current?.focus({ preventScroll:true })` when focus is in the popup or on `body` |
| `aria-expanded` | `Select` combobox has it natively. For the `Dropdown`/`Popover` triggers (assignees, labels, billable, recurring) hold `open` in state and set `aria-expanded={open}`, `aria-haspopup="listbox" \| "dialog"` |
| Date/time pickers | AntD pickers open on **input focus**, so tabbing through the bar would pop each one open. In summary mode open them only on click or `Enter`/`Space`/`ArrowDown` (ignore `onOpenChange(true)` fired by focus) |
| Accessible name | Every chip has `aria-label="<Field>: <value>"` (e.g. `Priority: High`, `Labels: Bug, UI, Q4`, `Due date: Dec 24`) |
| Read-only/guest | Chips render static (`.is-static`, not focusable except where they carry a Tooltip, `tabIndex=0` as the `+N` chip does today). No popup |

### 3.3 Expand / collapse
- **Header:** `<button type="button" class="wl-details-toggle" aria-expanded aria-controls="task-details-panel">` showing a 10px chevron (rotates 90° when open, `transform` only) + "Details" (`Typography.Text strong`, same look as the other panels, 36px high). Whole row is the hit target; `Enter`/`Space` toggle.
- **Default:** collapsed (`mode='summary'`). Expanded state is per open task and not persisted (§0.3). Programmatic expand when the user clicks the **empty-state** button or a validation error needs the full form.
- **Expanded:** header + full form; the chip bar is **not** rendered (no duplicate information). Collapse → bar returns.
- `defaultCollapseKeys` and the `collapseActiveKeys` auto-expand effects drop `'details'`. For the software drawer, `SOFTWARE_SECTION_ORDER` keeps `details` in its position; the same `TaskDetailsSection` is used (software chip set: add Status always first, then Epic, Release if set; Story points when `> 0`; Blocked when `is_blocked`; they follow the same compaction rules).
- Expanding/collapsing animates nothing (instant), avoiding height animation (Floor).

## 4. Narrow viewports (360px / 320px) — one line, zero overflow
Compaction is **deterministic and measured**, not breakpoint-guessed: after layout, a `ResizeObserver` on the bar compares `scrollWidth` to `clientWidth` and steps `data-compact` from 0 upward until it fits (re-run on resize, on task change and on field change; `useLayoutEffect` to avoid a visible flash).

| Level | What becomes 24×24 icon-only (text moved to `aria-label` + `title`) | Order logic |
|---|---|---|
| 0 | nothing | full chips |
| 1 | Recurring, Billable, Time Estimation, Due Time | secondary, text is predictable from the icon |
| 2 | Labels (dot only), Phase | |
| 3 | Due Date | |
| 4 | Assignees (first avatar only, no name/`+N`), Priority (glyph only) | highest value kept longest |
| 5 (overflow) | trailing `+N` 24×24 chip replaces the lowest-priority chips that still do not fit; clicking it expands Details and focuses the first hidden field | only the software drawer with many fields can reach this; the 9 standard chips fit at level 4 |

Fit guarantee: standard drawer, all 9 chips at level 4 = 9×24 + 8×6 = **264px** ≤ 320 − 2×16 = 288px. The `.bar` keeps `overflow:hidden` as a last-resort clip so the drawer can never scroll horizontally. Truncation (levels 0–3): text parts ellipsize (`min-width:0`, 96/140px caps); icon-only chips never shrink (`flex:none`). Expanded at 320px: see §1.3.

## 5. Edge cases (`edge-*.png`)
| Case | Behaviour |
|---|---|
| **No non-default fields** | Bar shows one ghost 24px button `+ Add details` (dashed border, `--wl-text-secondary`; i18n `taskInfoTab.details.add-details`). Click = expand (same as header). Bar height stays 24px, so setting the first field causes no layout jump. Read-only/guest with nothing set: static muted text "No details set" |
| Many labels | One merged chip `● <first> +N`; Tooltip (hover and focus) lists every label; full management stays in the dropdown |
| Many assignees | Max 3 avatars then `+N`; chip `aria-label` lists names |
| Long values | Phase / label / assignee names ellipsize with `title`; chip `max-width:180px`; bar never wraps |
| Read-only / guest (`isReadOnly`, `isGuest`) | Static chips (no hover/cursor/popup); Labels dropdown not rendered for guests (as today); header toggle still works so guests can read the full form |
| Free plan (Recurring/Notify upsell) | Recurring chip is never shown for free plan (`isFree`); expanded keeps the existing crown/upsell |
| Overdue date | Out of scope (no extra colour) |
| Task changes while open | `data-details-set` is derived from live `task`; chips appear/disappear from socket updates without re-mounting fields |

## 6. Delta table (Details block)
| Metric | Current (PR #50) | Target | Gate |
|---|---|---|---|
| Default state | Expanded (`'details'` in `defaultCollapseKeys`); Description/Sub Tasks below the fold | Collapsed; 24px chip row (~60px incl. header) | Finish |
| Value alignment | `justify-content:flex-start`, values hug the key column | `flex-end`, one right axis | Finish |
| Chip height / gap | n/a | 24px / 6px | Finish |
| Controls in bar | n/a | real controls, no clones | Floor (wiring) |
| Estimation sub-labels | "Hours"/"Minutes" text, stacks at ≤480px | `h`/`m` suffix, single line always | Finish |
| Recurring `marginBottom` | inline 16px | 4px pitch like other rows | Finish |
| Focus ring in clipped row | n/a | 3px padding/negative margin keeps ring visible | Floor |

## 7. Files to change
`worklenz-frontend/src/`
- `components/task-drawer/shared/info-tab/task-details-form.tsx` — `mode` prop, context, `DetailsField` wrappers, `--summary` class, reorder Due Date/Recurring children.
- **new** `…/info-tab/task-details-section.tsx` — header toggle, per-task state, chip bar host, compaction hook (`useChipBarFit`), empty state.
- **new** `…/info-tab/details/details-summary-state.ts` (+ `.test.ts`), `details-field.tsx`, `task-details-mode-context.ts`.
- `…/info-tab/task-drawer-info-tab.tsx` — remove `details` item and key from `Collapse`/`defaultCollapseKeys`/auto-expand effects; render `TaskDetailsSection` (standard and `SOFTWARE_SECTION_ORDER`).
- `…/details/task-drawer-labels/task-drawer-labels.tsx`, `task-drawer-billable/`, `task-drawer-recurring-config/`, `task-drawer-estimation/`, `task-drawer-due-date/`, `task-drawer-assignee-selector/` — summary variants + `aria-expanded`/focus return; no handler changes.
- `…/details/task-drawer-priority-selector/`, `task-drawer-phase-selector/` — CSS only (+ `aria-label`).
- `styles/design-tokens.css` — chip tokens (§2.1), `--wl-prop-label-width` 96px at ≤360px.
- `styles/task-properties.css` — right axis rules (§1); new `styles/task-details-summary.css` (bar, chip skin, states, compaction levels).
- `public/locales/*/task-drawer/task-drawer.json` — `taskInfoTab.details.toggle`, `add-details`, `no-details`, `summary-label`, `hours-short`, `minutes-short`, `more-details` (+N) in every locale already shipped (fallback `defaultValue` in code, as the file does today).
- `DESIGN.md` — add chip tokens + "Details collapsed by default / right-axis values" rule.

## 8. Wiring-preservation checklist
- [ ] `TASK_PRIORITY_CHANGE`, `QUICK_ASSIGNEES_UPDATE`, labels add/remove, `TASK_PHASE_CHANGE`, due date / due time / estimation / billable / recurring emits and Redux dispatches unchanged.
- [ ] Priority socket listener still mounted while collapsed (fields are hidden, not unmounted).
- [ ] `form.setFieldsValue` on task change, `previousTaskIdRef` logic, validators on hours/minutes unchanged.
- [ ] `disabled={isReadOnly}`, `isGuest`, `canCreateTask` still gate every control; free-plan upsells intact.
- [ ] `TaskDrawerAssigneeSelector` still `disabled={!canCreateTask}` and focuses its search input on open.
- [ ] Hidden fields remain in the accessibility tree only through `display:none` (not reachable by Tab/screen reader while hidden).
- [ ] Other `Collapse` panels (Description, Sub Tasks, Dependencies, Attachments, Comments…) behave as before, including the attachments auto-expand.

## 9. Visual-evidence rules honoured
Colours go through tokens; no `transition: all`; no height/width animation; `prefers-reduced-motion` respected; focus ring visible and un-clipped; `min-width:0` + ellipsis everywhere; zero horizontal overflow at 320px.

## 10. Verification checklist (AI · Tester / AI · Reviewer)
Screenshots from the **running app**, light and dark, for: (a) Details collapsed, (b) Details expanded, (c) 360px and 320px collapsed, (d) 320px expanded, (e) empty state, (f) guest.
1. **Collapsed default:** open any task → Details collapsed, Description and Sub Tasks visible without scrolling; only non-default chips shown in order of §2.4; bar is one row, chip `height:24px`, `column-gap:6px`.
2. **Right axis:** in DevTools, for each expanded row compare the right edge of the value content with the row content right edge; difference ≤ 0.5px for Task Key, Phase, Assignees, Due Date, Due Time, Time Estimation, Priority, Labels, Billable, Recurring, Notify at 720, 520, 360, 320px. Keys all start at the same x.
3. **Click-through:** click each of the 9 chips → its picker opens immediately (priority/phase list, members, labels, date panel, time panel, estimation inputs focused, billable popover, recurring popover); choosing a value updates the chip and the other views (list/board) as before; clearing a value makes its chip disappear.
4. **Keyboard:** Tab through chips in order; `Enter`/`Space` opens; `Esc` closes and focus returns to the chip; `aria-expanded` toggles; date/time pickers do **not** open on Tab alone; header toggle `Enter`/`Space`, `aria-expanded`/`aria-controls` correct.
5. **Narrow:** 360px and 320px: no horizontal scrollbar on the drawer body or `document`; `data-compact` steps as §4; icon-only chips have `aria-label` + `title`.
6. **Edge:** empty state shows `+ Add details`; 5+ labels and 5+ assignees; 60-char phase/label names; guest and read-only users (no popups, no hover fill, text still ≥4.5:1).
7. **Theme:** contrast values in `palette-swatches.png` reproduce in dark and light; focus ring visible on every chip in both.
8. **Regression:** `TaskDetailsForm`, `task-drawer-info-tab` and `subtask-table` tests pass; new tests for `getDetailsSummaryState` (each non-default rule, incl. Medium priority, `0h 0m`, time without date) and for toggle default/reset on task change.
