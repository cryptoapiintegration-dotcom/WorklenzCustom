# TAS-66 — Visual spec: threaded / assigned / resolved comments (Task Drawer)

Scope: `worklenz-frontend/src/components/task-drawer/shared/info-tab/comments/` plus the footer composer `info-tab-footer.tsx`.
Screenshots: `design/TAS-66/screenshots/<scenario>__<light|dark>__<desktop|mobile>.png` (desktop = 720px drawer, 24px padding; mobile = 375px, 16px padding). Numbered pink markers match the **Annotation legend**. Markers are annotation only, not UI. The renderer has no emoji font, so reactions show icon stand-ins. Real UI keeps the existing reaction bar.
Generator source: `design/TAS-66/mock/` (static HTML, not production code).

## 0. Rules
- All new colors come from Ant Design tokens via `theme.useToken()` (inline style or CSS variables). Do not add hex values. Existing bubble colors (`#f0f2f5`/`#2a2a2a`, own `#e1f3ff`/`#1e3a5f`) and the existing mention, reaction and hover-bar CSS stay as they are.
- Effective token values (app theme config: primary `#1890ff` light / `#177ddc` dark, container `#1f1f1f` dark, `borderRadius` 6):

| Token | Light | Dark |
|---|---|---|
| colorPrimary | #1890ff | #176dbe |
| colorPrimaryHover | #40a9ff | #388ed3 |
| colorPrimaryActive | #096dd9 | #165896 |
| colorPrimaryBg | #e6f7ff | #153450 |
| colorPrimaryBorder | #91d5ff | #153450 |
| colorSuccess | #52c41a | #49aa19 |
| colorSuccessBg | #f6ffed | #162312 |
| colorSuccessBorder | #b7eb8f | #274916 |
| colorError (icon/border only) | #ff4d4f | #dc4446 |
| colorErrorActive (light error text) | #d9363e | — |
| colorErrorHover (dark error text) | — | #e86e6b |
| colorText | rgba(0,0,0,.88) | rgba(255,255,255,.85) |
| colorTextSecondary | rgba(0,0,0,.65) | rgba(255,255,255,.65) |
| colorTextTertiary | rgba(0,0,0,.45) | rgba(255,255,255,.45) |
| colorTextQuaternary | rgba(0,0,0,.25) | rgba(255,255,255,.25) |
| colorBgContainer | #ffffff | #1f1f1f |
| colorBgElevated | #ffffff | #1f1f1f |
| colorBorder | #d9d9d9 | #424242 |
| colorBorderSecondary | #f0f0f0 | #303030 |
| colorFillSecondary | rgba(0,0,0,.06) | rgba(255,255,255,.06) |
| colorFillTertiary | rgba(0,0,0,.04) | rgba(255,255,255,.04) |
| boxShadowSecondary | AntD default | AntD default |

- Swatches with WCAG ratios for every token below: `screenshots/palette-swatches.png`. `colorError`, `colorPrimary` and `colorSuccess` fail 4.5:1 as text on both surfaces, so they are used for icons, borders, fills and focus rings only. Text uses the tokens listed in the table below.
- Text contrast: use `colorTextSecondary` or darker for any actionable text. `colorTextTertiary` is for timestamps and decorative meta only (it fails AA on white).
- Radii: controls 6, containers 8, bubbles 12 (existing), chips and pills 11.
- 8px rhythm: 4/8/12/16/36.
- Motion: 150ms opacity/background only. Reply insert and resolved collapse use a 200ms fade/height transition (`prefers-reduced-motion`: none).

Note: the primary button (white on `colorPrimary`) is 3.24:1 in Light. That is the existing AntD default used across the app, not a new pairing; it is out of scope here.

## 1. Structure

```
thread (margin-bottom 12)
├─ root comment            (existing markup, unchanged)  [1]
├─ thread action row       [2] Reply [3] · Resolve/Reopen [4] · Assign/chip [5]
├─ replies container       [6]  margin-left 36 (mobile 32)
│   ├─ "Show N earlier replies" [10]  (only when > 3 replies)
│   ├─ reply … reply       [7]
│   └─ inline reply composer [8] (only when open)
```
The list is flat from the API; the client groups by `parent_comment_id` and orders by `created_at`. Threads are ordered by the root's `created_at` (existing day separators stay on roots only). A new reply does not move its thread.

## 2. Element table (values identical in both themes unless a color token is listed)

| # | Element | Size / spacing | Light token → Dark token (same names) |
|---|---|---|---|
| 1 | Root comment | existing; no change | existing |
| 2 | Thread action row | margin-top 4, margin-left 36 (aligned with bubble; for the current user's right-aligned root: margin-right 36, justify end), min-height 24, gap 4, wraps on narrow | — |
| 3 | Reply button (`Button type="text" size="small"`) | h 24, padding 0 6, 12px/20px, icon `RollbackOutlined` 12 + gap 4, radius 6 | text `colorTextSecondary`; hover bg `colorFillTertiary` + text `colorText`; pressed bg `colorFillSecondary`; focus-visible outline 2px `colorPrimary` offset 1 |
| 4 | Resolve / Reopen (same button style) | icon `CheckCircleOutlined` + "Resolve"; resolved: `UndoOutlined` + "Reopen"; root comments only | same as Reply |
| 5a | Assign button (unassigned) | same as Reply, icon `UserAddOutlined`, label "Assign" | same as Reply |
| 5b | Assignee chip (assigned) | h 22, radius 11, padding 0 4 0 2, gap 4, avatar 18, name 12/20, max-width 160 (mobile 116), name ellipsis + Tooltip with full name; clear button 16×16 round with `CloseOutlined` 8 | bg `colorFillTertiary`, border 1px `colorBorderSecondary`, name `colorText`, ✕ `colorTextTertiary` (hover bg `colorFillSecondary`). Assigned to current user: bg `colorPrimaryBg`, border `colorPrimaryBorder` (light) / `colorPrimary` (dark) |
| 5c | Chip in read-only context (resolved thread) | same chip, no ✕, padding-right 8, name `colorTextSecondary`, never highlighted as "me" | bg `colorFillTertiary`, border `colorBorderSecondary` |
| 6 | Replies container + connector | margin-left 36 (mobile 32), margin-top 6; connector 2px `colorBorder` at x = 14 (avatar center of the root, mobile 12) with 10px-radius elbow into each reply row | `colorBorder` |
| 7 | Reply (compact) | avatar 24, gap 8, author 12/600, time 12 `colorTextTertiary`, bubble padding 6/10, radius 12, max-width 90% (mobile 96%), body 13/1.4; rows gap 10; own replies right-aligned exactly like own roots | bubble colors: existing |
| 8 | Inline reply composer | sits in the replies container after the last reply (or directly under the root if no replies); container border 1px `colorBorder`, radius 8, padding 8, bg `colorBgContainer`; header "Replying to **Name**" 12 `colorTextSecondary` + close `CloseOutlined` 10 (20×20 hit); editor = existing `RichCommentEditor` minHeight 60, maxHeight 160, focus: border `colorPrimary` + 2px ring `controlOutline`; footer row gap 8, mt 8: [Assign chip/button] … hint "Ctrl+Enter to send" 11 `colorTextSecondary` (hidden on mobile) · Cancel (`size="small"`) · Reply (`type="primary" size="small"`) | AntD defaults |
| 9 | Assignee picker (Popover, trigger click) | width 240 (mobile `min(280px, 100vw − 32px)`), padding 8, radius 8, bg `colorBgElevated`, `boxShadowSecondary`; search input small h 28; rows h 36, avatar 24, name 13/500 + email 11 `colorTextSecondary` (ellipsis); max-height 216 (6 rows) scroll; footer "Clear assignee" text button (disabled when none) separated by 1px `colorBorderSecondary` | hover row `colorFillTertiary`; selected row bg `colorPrimaryBg` + `CheckOutlined` 12 (text `colorText` in both themes). Placement: `bottomLeft` in threads, `topRight` in the footer composer. Current user listed first with "(you)" |
| 10 | "Show N earlier replies" | link button h 24, 12px, icon `DownOutlined` 10; sits at the top of the replies container | `colorPrimaryActive` (light, 5.0:1) / `colorPrimaryHover` (dark, 4.7:1); hover underline |
| 11 | Resolved thread summary | min-height 48, padding 6/8/6/12, radius 8, border 1px `colorSuccessBorder`, bg `colorSuccessBg`, gap 8. Left `CheckCircleFilled` 16 `colorSuccess`. Line 1 (13, ellipsis): **Author:** root text snippet. Line 2 (12 `colorTextSecondary`, ellipsis): "Resolved by **Name** · time · N comments". Right: read-only chip (5c), "Reopen" text button, expand/collapse icon button 24×24 (`DownOutlined`/`UpOutlined`, `aria-expanded`). Mobile: chip is avatar-only (18), Reopen is icon-only (with `aria-label`/Tooltip) | success tokens above |
| 12 | "Show resolved (N)" toggle | toolbar row above the list, right-aligned, mb 4: `Switch size="small"` + 12px label `colorTextSecondary`; rendered only when N > 0. **Default: off**; not persisted (resets when the drawer reopens); N = number of resolved root threads | AntD default Switch |
| 13 | Soft-deleted root | existing deleted bubble ("This message was deleted", italic, `colorTextTertiary`); **no** action row (no Reply, Resolve or Assign); replies stay visible and fully interactive | existing |
| 14 | Orphan placeholder (root missing from the list, e.g. 90-day lock) | pill, padding 6/12, radius 12, 1px **dashed** `colorBorder`, `LockOutlined` 12 + 12px text "Original comment is hidden by the 90-day history limit" `colorTextSecondary`, margin-left 36 (mobile 0); replies render under it with the normal connector; no Reply, Resolve or Assign for this thread. Do not render replies as roots | tokens |
| 15 | Action loading / error | loading: button disabled, icon → `LoadingOutlined` (spin), label "Resolving…" / "Reopening…" / "Assigning…", `aria-busy`, text `colorTextQuaternary`. Error: revert optimistic state, show inline 12px text in `colorErrorActive` (light) / `colorErrorHover` (dark) with `ExclamationCircleFilled` + "Couldn't resolve thread." + link "Retry" at the end of the action row for 8s or until the next interaction; also `role="alert"`. Reply-send error: inline error-text-colored line (same tokens) under the editor "Failed to send reply. Try again." and the text is preserved | error text tokens above |
| 16 | Attachments, mentions, reactions in replies | unchanged components: mention pill and attachment chips exist already; reaction bar uses existing `comment-reactions-bar.css` (absolute, bottom −12, left 10 inside a reply). Bubble gets margin-bottom 12 when it has reactions | existing |

## 3. Behavior decisions (no open questions)
- Reply: one level only. The Reply button exists on root comments only. Replies have no Reply button. Replying to a reply is done through the thread's composer, which always posts to the root.
- Opening the reply composer focuses the editor and scrolls it into view. Only one inline composer is open at a time (opening another keeps its draft per thread). Esc closes an empty composer; a composer with text asks nothing and keeps the draft in memory for the session.
- Collapse of long threads: more than 3 replies → show the last 2 plus "Show N earlier replies" (N = hidden count). After expanding, show all (no "collapse" control). Newly arrived or just-posted replies and deep links (`#comment-<id>`) to a hidden reply expand the thread automatically.
- Assign: root and replies can be assigned. Roots use the action row (5a/5b). Replies show the chip under the reply bubble when assigned (mt 2); to assign or change an assignee on a reply use the hover-bar "Assign" icon (`UserAddOutlined`, 14, added before copy-link in the existing hover bar). The picker also appears in both composers (footer composer: between Attach and Cancel; reply composer: footer row). Selecting a member sets the chip; ✕ or "Clear assignee" clears it (null).
- Resolve: root comments only. Resolving collapses the thread to the summary (11) immediately when "Show resolved" is off (the thread disappears with a 200ms fade) and to the collapsed summary when on. Reopen restores the thread. Resolved threads cannot receive new replies (Reply button hidden); reopen first.
- Resolved + assigned: the summary shows the read-only chip. When expanded, the root's action row shows only Reopen and the chip, read-only. Reassigning requires reopening.
- Expanded resolved thread: the summary stays on top as the header; the thread renders below it with the connector in `colorSuccessBorder`.
- All threads resolved and the toggle is off: empty state text "All threads are resolved." (13, `colorTextSecondary`, centered, py 16) with a "Show resolved" link button.
- Permissions: Reply, Assign and Resolve render for every non-guest member (guests: none of the new controls). A 403/400 from the API is handled as an action error (15).
- Real-time (Socket.IO) updates patch the thread in place with no scroll jump. Row heights are stable, since action rows are always rendered (no hover-reveal layout shift).
- Touch (`hover: none`): the action row is already always visible; the existing hover bar rules are unchanged.

## 4. Accessibility
- Threads: wrapper `role="group"` with `aria-label="Thread by {author}"`; the replies container is a `ul`/`li` list (`aria-label="{N} replies"`).
- Reply/Resolve/Reopen/Assign are real `<button>`s (AntD Button). Icon-only variants (mobile Reopen, summary chevron, composer close, chip ✕) need `aria-label` plus Tooltip. Chip button: `aria-label="Assigned to {name}. Change assignee"`; the ✕: `aria-label="Remove assignee"`.
- Picker: `role="listbox"`, arrow-key navigation, Enter selects, Esc closes and returns focus to the trigger. Filter input has a label.
- Toggle: `role="switch"` (AntD Switch) with an associated label; summary chevron `aria-expanded`.
- Focus-visible: 2px `colorPrimary` outline, offset 1. Never remove the outline. Status messages (errors, "Resolved") use `aria-live="polite"` / `role="alert"`.
- Min hit area: 24px on desktop; on touch (`pointer: coarse`) action-row buttons get min-height 32 and chip ✕ gets a 24px hit area (padding, no visual change).

## 5. i18n keys (all with `defaultValue`)
`taskInfoTab.comments.reply` "Reply" · `.replyingTo` "Replying to {{name}}" · `.replyPlaceholder` "Write a reply…" · `.sendReply` "Reply" · `.replyFailed` "Failed to send reply. Try again." · `.resolve` "Resolve" · `.reopen` "Reopen" · `.resolving` "Resolving…" · `.reopening` "Reopening…" · `.resolveFailed` "Couldn't resolve thread." · `.reopenFailed` "Couldn't reopen thread." · `.retry` "Retry" · `.assign` "Assign" · `.assignedTo` "Assigned to {{name}}" · `.removeAssignee` "Remove assignee" · `.clearAssignee` "Clear assignee" · `.searchMembers` "Search members" · `.you` "you" · `.showResolved` "Show resolved ({{count}})" · `.resolvedBy` "Resolved by {{name}} · {{time}} · {{count}} comments" (plural) · `.showEarlierReplies` "Show {{count}} earlier replies" (plural) · `.replyCount_one/_other` · `.allResolved` "All threads are resolved." · `.parentUnavailable` "Original comment is hidden by the 90-day history limit" · `.expandThread`/`.collapseThread`.

## 6. Annotation legend and screenshot index
Legend numbers = element table rows (1–16). Marker 12 = toggle; 2–5 = action row parts.

| Scenario | Covers |
|---|---|
| `thread` | open threads, replies with mention/attachment/reactions, own reply, assigned (me/other, long-name truncation) and unassigned roots, toggle off |
| `reply-composer` | inline reply composer with chosen assignee |
| `assignee-picker` | picker open (selected + hover row, clear action) |
| `long-thread` | collapsed long thread, "Show N earlier replies" |
| `resolved-hidden` | toggle default (off), open thread only |
| `resolved-shown` | toggle on: collapsed resolved summary (assigned + resolved), expanded resolved thread with Reopen, open thread |
| `deleted-orphan` | soft-deleted root with replies; orphan reply under the 90-day placeholder |
| `action-states` | resolve loading, resolve error + Retry, hover bar, keyboard focus ring, reply-send loading and error |
| `composer` | footer composer with Assign chip and picker (topRight) |
Each scenario exists as Light/Dark × desktop/mobile (36 images).
