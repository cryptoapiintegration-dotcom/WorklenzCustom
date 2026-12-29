import slug from "slugify";
import moment from "moment";
import lodash from "lodash";
import sanitizeHtml from "sanitize-html";

import { customAlphabet } from "nanoid";
import { AvatarNamesMap, NumbersColorMap, WorklenzColorCodes } from "./constants";
import { send_to_slack } from "../shared/slack";
import { IActivityLogChangeType } from "../services/activity-logs/interfaces";
import { IRecurringSchedule } from "../interfaces/recurring-tasks";

export { decodeHtmlEntities, escapeHtmlEntities, getHtmlTextSearchVariants } from "./html-entity-utils";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const error_codes = require("./postgresql-error-codes");

export function log_error(error: any, user: any | null = null, sendToSlack = true) {
  const msg = error_codes[error.code];
  if (msg) {
    console.log("\n==== BEGIN ERROR ====\n");
    console.trace(`ERROR [${error.code}]: ${msg}\n`);
  }

  console.log("\n");
  console.error(error);
  console.log("\n==== END ERROR ====\n");

  const err = user ? {
    user: user || null,
    error
  } : error;
  if (sendToSlack)
    send_to_slack(err);
}

/** Returns true if node env is production */
export function isProduction() {
  return process.env.NODE_ENV === "production";
}

/** Returns true if uat or dev */
export function isTestServer() {
  const hostname = process.env.HOSTNAME;
  return hostname === "dev.worklenz.com" || hostname === "uat.app.worklenz.com";
}

/** Returns true if localhost:3000 or localhost:4200 */
export function isLocalServer() {
  const allowedUrls = ["localhost:5173", "localhost:5174", "localhost:4200", "localhost:3000", "127.0.0.1:3000", "localhost:5000"];
  const frontendUrl = process.env.FRONTEND_URL;
  return allowedUrls.includes(frontendUrl || "");
}

/** Returns true of isLocal or isTest server */
export function isInternalServer() {
  return isLocalServer() || isTestServer();
}

/**
 * String value to a URL-friendly string
 * @param str {String}
 * @returns string
 */
export function slugify(str: string): string {
  return slug(str || "", {
    replacement: "-", // replace spaces with replacement
    remove: /[*+~.()'"!:@]/g, // regex to remove characters
    lower: true, // result in lower case
  });
}

export function smallId(len: number) {
  /**
   * Create nanoid instance with a specific alphabet
   * `Alphabet: 0123456789`
   * @returns e.g. 458652
   */
  return customAlphabet("0123456789", len)();
}

export function isValidateEmail(email: string) {
  const re =
    /^(([^<>()\[\]\\.,;:\s@"]+(\.[^<>()\[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/;
  return re.test(String(email).toLowerCase());
}

export function isValidPhoneNumber(phone: string) {
  if (!phone || phone.trim() === '') return true; // Optional field

  // Use libphonenumber-js for robust international phone validation
  try {
    const { parsePhoneNumber } = require('libphonenumber-js');
    const phoneNumber = parsePhoneNumber(phone.trim());
    return phoneNumber ? phoneNumber.isValid() : false;
  } catch (error) {
    // If parsing fails, the number is invalid
    return false;
  }
}

export function toTsQuery(value: string) {
  return `${value.replace(/\s/g, "+").replace(/\(|\)/g, "")}:*`;
}

function nextChar(c: string) {
  return String.fromCharCode(c.charCodeAt(0) + 1);
}

function numberToAlpha(num: number) {
  if (num < 1 || num > 26) {
    throw new Error("Number must be between 1 and 26.");
  }

  // Convert the number to an ASCII code by adding 64
  const asciiCode = num + 64;

  // Convert the ASCII code to the corresponding character
  return String.fromCharCode(asciiCode);
}

export function getColor(name?: string, next = false) {
  const char = name?.replace(/[^a-zA-Z0-9]/g, "").charAt(0).toUpperCase() || "A";

  const map = /\d/.test(char)
    ? NumbersColorMap
    : AvatarNamesMap;

  return map[next ? nextChar(char) || char : char];
}

export function toMinutes(hours?: number, minutes?: number) {
  return ~~((hours || 0) * 60) + (minutes || 0);
}

export function toSeconds(hours: number, minutes: number, seconds: number) {
  return (hours * 3600) + (minutes * 60) + seconds;
}

export function toMilliseconds(hours: number, minutes: number, seconds: number) {
  return ((hours * 3600) + (minutes * 60) + seconds) * 1000;
}

export function toRound(value: string | number) {
  return /\d+/.test(value as string)
    ? Math.ceil(+value)
    : 0;
}

/** Convert bytes to human-readable format (e.g. 1000 bytes - 1 kb) */
export function humanFileSize(size: number) {
  const i = size == 0 ? 0 : ~~(Math.log(size) / Math.log(1024));
  return `${(+(size / Math.pow(1024, i)).toFixed(2))} ${["B", "KB", "MB", "GB", "TB"][i]}`;
}

export function getRandomColorCode() {
  // Using bitwise is faster than Math.floor
  return WorklenzColorCodes[~~(Math.random() * WorklenzColorCodes.length)];
}

export function sanitize(value: string) {
  if (!value) return "";

  const escapedString = value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");

  return sanitizeHtml(escapedString);
}

// Единый GFM allowlist для описаний задач и комментариев.
// Важно: `style` не разрешается в описаниях (только валидированный `color` на `span` в комментариях),
// а `a[href]` ограничивается http/https/mailto и относительными `/...` без `//`.
const GFM_ALLOWED_TAGS = [
  "h1", "h2", "h3", "h4", "h5", "h6",
  "p", "br", "hr",
  "strong", "b", "em", "i", "s", "del", "strike", "u",
  "code", "pre", "blockquote",
  "ul", "ol", "li",
  "a",
  "table", "thead", "tbody", "tr", "th", "td",
  "span", "label", "input", "div",
  "details", "summary",
];

const GFM_BASE_ALLOWED_ATTRIBUTES: sanitizeHtml.IOptions["allowedAttributes"] = {
  a: ["href", "target", "rel", "class"],
  ul: ["class", { name: "data-type", values: ["taskList"] }],
  ol: ["start"],
  li: [
    "class",
    { name: "data-list", values: ["bullet", "ordered", "checked", "unchecked"] },
    { name: "data-type", values: ["taskItem"] },
    { name: "data-checked", values: ["true", "false"] },
  ],
  input: [
    { name: "type", values: ["checkbox"] },
    "checked",
    "disabled",
    "aria-label",
  ],
  label: [
    { name: "contenteditable", values: ["false"] },
  ],
  span: [
    "class",
    { name: "data-type", values: ["mention"] },
    "data-id",
    "data-label",
    "data-color",
  ],
  table: ["class"],
  th: ["colspan", "rowspan", { name: "align", values: ["left", "center", "right"] }],
  td: ["colspan", "rowspan", { name: "align", values: ["left", "center", "right"] }],
  code: ["class"],
  pre: ["class"],
  blockquote: ["class"],
  div: ["class"],
  details: ["open"],
};

const GFM_ALLOWED_CLASSES: sanitizeHtml.IOptions["allowedClasses"] = {
  span: ["mention", "mentions"],
  a: ["comment-link"],
  blockquote: ["rich-blockquote"],
  ul: ["rich-task-list"],
  li: ["rich-task-item", "is-checked"],
  div: ["rich-task-item-content"],
  table: ["rich-table"],
  pre: ["rich-code-block", /^language-[a-z0-9_-]+$/i],
  code: ["rich-code-block", /^language-[a-z0-9_-]+$/i],
};

const SAFE_GFM_URL_RE = /^(?:(?:https?|mailto):|\/(?![/\\]))/i;
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const MAX_TABLE_CELL_SPAN = 100;

const isValidTableCellSpan = (value: string): boolean => {
  if (!POSITIVE_INT_RE.test(value)) return false;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= MAX_TABLE_CELL_SPAN;
};

const sanitizeTableCellAttribs = (tagName: string, attribs: sanitizeHtml.Attributes) => {
  const nextAttribs = { ...attribs };
  if (nextAttribs.colspan !== undefined && !isValidTableCellSpan(nextAttribs.colspan)) {
    delete nextAttribs.colspan;
  }
  if (nextAttribs.rowspan !== undefined && !isValidTableCellSpan(nextAttribs.rowspan)) {
    delete nextAttribs.rowspan;
  }
  return { tagName, attribs: nextAttribs };
};

const GFM_TRANSFORM_TAGS: sanitizeHtml.IOptions["transformTags"] = {
  a: (tagName, attribs) => {
    const nextAttribs: sanitizeHtml.Attributes = {
      ...attribs,
      target: "_blank",
      rel: "noopener noreferrer nofollow",
    };
    if (nextAttribs.href !== undefined) {
      // Удаляем управляющие и пробельные символы до проверки схемы, чтобы блокировать обходы вида `java\tscript:`.
      // eslint-disable-next-line no-control-regex
      const normalizedHref = nextAttribs.href.replace(/[\u0000-\u0020]+/g, "");
      if (!SAFE_GFM_URL_RE.test(normalizedHref)) {
        delete nextAttribs.href;
      }
    }
    return { tagName, attribs: nextAttribs };
  },
  input: (tagName, attribs) => {
    // Оставляем не-checkbox input без подмены типа, чтобы exclusiveFilter удалил сам тег.
    if (attribs.type !== "checkbox") {
      return { tagName, attribs };
    }
    return {
      tagName,
      attribs: {
        ...attribs,
        type: "checkbox",
        disabled: "",
      },
    };
  },
  label: sanitizeHtml.simpleTransform("label", {
    contenteditable: "false",
  }),
  th: sanitizeTableCellAttribs,
  td: sanitizeTableCellAttribs,
};

const gfmExclusiveFilter = (frame: sanitizeHtml.IFrame): boolean =>
  frame.tag === "input" && frame.attribs.type !== "checkbox";

const RICH_TEXT_SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: GFM_ALLOWED_TAGS,
  allowedAttributes: GFM_BASE_ALLOWED_ATTRIBUTES,
  allowedClasses: GFM_ALLOWED_CLASSES,
  allowedSchemes: ["http", "https", "mailto"],
  allowProtocolRelative: false,
  transformTags: GFM_TRANSFORM_TAGS,
  exclusiveFilter: gfmExclusiveFilter,
  disallowedTagsMode: "discard",
  enforceHtmlBoundary: true,
};

/** Sanitizes a Quill-authored or Markdown-converted task/description HTML body. */
export function sanitizeRichTextDescription(value: string | null): string {
  if (!value) return "";
  return sanitizeHtml(value, RICH_TEXT_SANITIZE_OPTIONS);
}

// Client Portal discussion messages are authored in a Tiptap editor: paragraphs, headings, bold /
// italic / underline / strike, lists, links and @mention chips (span[data-type=mention]). Anything
// else is dropped. Links are forced to open safely and only http(s)/mailto are kept.
const DISCUSSION_SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ["p", "br", "h1", "h2", "h3", "strong", "b", "em", "i", "u", "s", "ul", "ol", "li", "a", "blockquote", "code", "pre", "span"],
  allowedAttributes: {
    a: ["href", "target", "rel"],
    li: ["data-list"],
    span: ["class", "data-type", "data-id", "data-label"],
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowProtocolRelative: false,
  allowedClasses: { span: ["mention"] },
  transformTags: {
    a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer nofollow" }),
  },
};

/** Sanitizes a discussion message body authored in the rich-text composer. */
export function sanitizeDiscussionHtml(value: string | null): string {
  if (!value) return "";
  return sanitizeHtml(value, DISCUSSION_SANITIZE_OPTIONS);
}

/** Sanitizes a Client Portal long-text field (notes, descriptions, responses) authored in the shared rich-text editor. */
export function sanitizePortalRichText(value: string | null | undefined): string {
  return sanitizeDiscussionHtml((value ?? "").trim());
}

/** Flattens HTML to text. Set preserveWhitespace for plain-text fields whose line breaks must be retained. */
export function htmlToPlainText(value: string | null, preserveWhitespace = false): string {
  if (!value) return "";
  const spaced = preserveWhitespace
    ? value
    : value.replace(/<\/(p|li|h[1-6]|blockquote|pre|div|tr|th|td)>|<(br|hr)\s*\/?>/gi, " ");
  const text = sanitizeHtml(spaced, { allowedTags: [], allowedAttributes: {} })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
  return (preserveWhitespace ? text : text.replace(/\s+/g, " ")).trim();
}

const NON_TEXT_COMMENT_ELEMENT_RE = /<(?:hr(?=\s|\/|>)|input\b[^>]*\btype=["']?checkbox["']?)[^>]*>/i;

/** Проверяет, содержит ли санитизированный HTML комментария видимый текст или разрешённые нетекстовые элементы (<hr>, checkbox). */
export function hasVisibleCommentContent(sanitizedHtml: string | null | undefined): boolean {
  if (!sanitizedHtml) return false;
  if (htmlToPlainText(sanitizedHtml).length > 0) return true;
  return NON_TEXT_COMMENT_ELEMENT_RE.test(sanitizedHtml);
}

/**
 * Sanitizes plain text fields (like user/project/task names) to prevent XSS attacks.
 * Strips all HTML tags and preserves sanitize-html's escaping of text content.
 *
 * @param value - The plain text to sanitize
 * @returns Sanitized plain text with HTML removed and HTML-sensitive characters escaped
 */
export function sanitizePlainText(value: string): string {
  if (!value) return "";

  return sanitizeHtml(value, {
    allowedTags: [],
    allowedAttributes: {},
  }).trim();
}

/**
 * Plain-text snippet for task activity logs (comments, attachment names, etc.).
 * Strips rich HTML but keeps sanitize-html entity escaping so decoded markup
 * characters are never persisted for later `innerHTML` sinks.
 */
export function toActivityLogPlainText(
  content: string | null | undefined,
  maxLength = 200
): string | null {
  if (!content) return null;
  const spaced = content.replace(/<\/(p|li|h[1-6]|blockquote|pre|div|tr|th|td)>|<(br|hr)\s*\/?>/gi, " ");
  const plain = sanitizePlainText(spaced).replace(/\s+/g, " ").trim();
  if (!plain) return null;
  if (plain.length <= maxLength) return plain;
  return `${plain.slice(0, Math.max(0, maxLength - 3))}...`;
}

/**
 * Sanitizes SVG/XML content to prevent XSS attacks via embedded scripts
 * Removes all script tags, event handlers, and dangerous elements from SVG files
 * Use this before storing SVG file content to prevent XSS via SVG upload
 * 
 * @param svgContent - The SVG/XML content to sanitize
 * @returns Sanitized SVG content safe for storage and display
 */
export function sanitizeSVG(svgContent: string): string {
  if (!svgContent) return "";

  // Use sanitize-html with strict SVG-safe configuration
  return sanitizeHtml(svgContent, {
    // Allow only safe SVG elements
    allowedTags: [
      'svg', 'g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon',
      'ellipse', 'text', 'tspan', 'defs', 'linearGradient', 'radialGradient',
      'stop', 'use', 'symbol', 'clipPath', 'mask', 'pattern', 'image',
      'foreignObject', 'marker', 'animate', 'animateTransform'
    ],
    // Allow only safe SVG attributes (no event handlers)
    allowedAttributes: {
      'svg': ['xmlns', 'viewBox', 'width', 'height', 'preserveAspectRatio', 'version'],
      'g': ['id', 'transform', 'fill', 'stroke', 'stroke-width', 'opacity'],
      'path': ['id', 'd', 'fill', 'stroke', 'stroke-width', 'transform', 'opacity'],
      'circle': ['cx', 'cy', 'r', 'fill', 'stroke', 'stroke-width', 'transform', 'opacity'],
      'rect': ['x', 'y', 'width', 'height', 'rx', 'ry', 'fill', 'stroke', 'stroke-width', 'transform', 'opacity'],
      'line': ['x1', 'y1', 'x2', 'y2', 'stroke', 'stroke-width', 'transform'],
      'polyline': ['points', 'fill', 'stroke', 'stroke-width', 'transform'],
      'polygon': ['points', 'fill', 'stroke', 'stroke-width', 'transform'],
      'ellipse': ['cx', 'cy', 'rx', 'ry', 'fill', 'stroke', 'stroke-width', 'transform', 'opacity'],
      'text': ['x', 'y', 'font-size', 'font-family', 'fill', 'text-anchor', 'transform'],
      'tspan': ['x', 'y', 'dx', 'dy', 'font-size', 'font-family', 'fill'],
      'linearGradient': ['id', 'x1', 'y1', 'x2', 'y2', 'gradientUnits'],
      'radialGradient': ['id', 'cx', 'cy', 'r', 'fx', 'fy', 'gradientUnits'],
      'stop': ['offset', 'stop-color', 'stop-opacity'],
      'use': ['href', 'xlink:href', 'x', 'y', 'width', 'height'],
      'image': ['href', 'xlink:href', 'x', 'y', 'width', 'height'],
      'clipPath': ['id'],
      'mask': ['id'],
      'pattern': ['id', 'x', 'y', 'width', 'height', 'patternUnits'],
      'marker': ['id', 'markerWidth', 'markerHeight', 'refX', 'refY', 'orient'],
      'animate': ['attributeName', 'from', 'to', 'dur', 'repeatCount'],
      'animateTransform': ['attributeName', 'type', 'from', 'to', 'dur', 'repeatCount']
    },
    // No javascript: or data: URLs
    allowedSchemes: ['http', 'https'],
    // Disallow script tags and event handlers
    allowedScriptHostnames: [],
    allowedScriptDomains: [],
    // Explicitly disallow script and other dangerous tags
    disallowedTagsMode: 'discard',
    // Remove all event handler attributes
    allowedIframeHostnames: [],
    // Parse as XML to preserve SVG structure
    parser: {
      lowerCaseTags: false,
      lowerCaseAttributeNames: false
    }
  });
}

/**
 * Sanitizes comment HTML while retaining rich formatting, mentions, and checklists.
 * Permits HTTP(S), mailto, and same-origin relative links, but rejects
 * protocol-relative URLs (href="//evil.example") to prevent open redirects.
 * Anchors are set to target="_blank" with rel="noopener noreferrer nofollow".
 * Inline styles are limited to color declarations, checklist labels are forced
 * to contenteditable="false", and input types to checkbox.
 *
 * @param content - The comment content to sanitize
 * @returns Sanitized HTML, or an empty string for empty input
 */
const COMMENT_SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: GFM_ALLOWED_TAGS,
  allowedAttributes: {
    ...GFM_BASE_ALLOWED_ATTRIBUTES,
    span: [
      "class",
      "style",
      { name: "data-type", values: ["mention"] },
      "data-id",
      "data-label",
      "data-color",
    ],
  },
  allowedClasses: GFM_ALLOWED_CLASSES,
  allowedSchemes: ["http", "https", "mailto"],
  allowProtocolRelative: false,
  allowedStyles: {
    span: {
      color: [
        /^#(0x)?[0-9a-f]{3,8}$/i,
        /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i,
        /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*([\d.]+)\s*\)$/i,
        /^hsl\(\s*(\d{1,3})\s*,\s*(\d{1,3}%)\s*,\s*(\d{1,3}%)\s*\)$/i,
        /^hsla\(\s*(\d{1,3})\s*,\s*(\d{1,3}%)\s*,\s*(\d{1,3}%)\s*,\s*([\d.]+)\s*\)$/i,
        /^[a-z]+$/i,
      ],
    },
  },
  transformTags: GFM_TRANSFORM_TAGS,
  exclusiveFilter: gfmExclusiveFilter,
  disallowedTagsMode: "discard",
  enforceHtmlBoundary: true,
};

export function sanitizeCommentContent(content: string): string {
  if (!content) return "";
  return sanitizeHtml(content, COMMENT_SANITIZE_OPTIONS);
}

export function escape(value: string) {
  return lodash.escape(sanitizeHtml(value));
}

export function unescape(value: string) {
  return lodash.unescape(value);
}

/**
 * Escapes characters that carry special meaning inside a regular expression so a
 * user-provided string can be embedded in a `RegExp` literal safely (prevents
 * regex-injection / ReDoS via crafted input).
 */
export function escapeRegExp(value: string): string {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isUnicode(value: string) {
  for (let i = 0, n = value.length; i < n; i++) {
    if (value.charCodeAt(i) > 255) return true;
  }
  return false;
}

export function formatDuration(duration: moment.Duration) {
  const empty = "0h 0m";
  let format = "";

  if (duration.asMilliseconds() === 0) return empty;

  const h = ~~(duration.asHours());
  const m = duration.minutes();
  const s = duration.seconds();

  if (h === 0 && s > 0) {
    format = `${m}m ${s}s`;
  } else if (h > 0 && s === 0) {
    format = `${h}h ${m}m`;
  } else if (h > 0 && s > 0) {
    format = `${h}h ${m}m ${s}s`;
  } else {
    format = `${h}h ${m}m`;
  }

  return format;
}

export function calculateMonthDays(startDate: string, endDate: string): string {
  const start: Date = new Date(startDate);
  const end: Date = new Date(endDate);

  const diffInMilliseconds: number = Math.abs(end.getTime() - start.getTime());
  const days: number = Math.floor(diffInMilliseconds / (1000 * 60 * 60 * 24));
  const months: number = Math.floor(days / 30);
  const remainingDays: number = days % 30;


  return `${months} ${months > 1 ? "months" : "month"} ${remainingDays} ${remainingDays !== 1 ? "days" : "day"}`;
}

export function int<T>(value: T) {
  return isNaN(+value) ? 0 : +value;
}

export function formatLogText(log: { log_type: IActivityLogChangeType; }) {
  if (log.log_type === IActivityLogChangeType.ASSIGN) return "added an ";
  if (log.log_type === IActivityLogChangeType.UNASSIGN) return "removed an ";
  if (log.log_type === IActivityLogChangeType.UPDATE) return "updated the ";
  if (log.log_type === IActivityLogChangeType.CREATE) return "added a ";
  if (log.log_type === IActivityLogChangeType.DELETE) return "removed a ";
  return log.log_type;
}

// Calculate the next start date based on the recurring schedule
export function calculateNextEndDate(schedule: IRecurringSchedule, lastDate: moment.Moment): moment.Moment {
  const nextDate = moment(lastDate);

  switch (schedule.schedule_type) {
    case "daily":
      return nextDate.add(1, "day");
    case "weekly":
      if (schedule.days_of_week && schedule.days_of_week.length > 0) {
        let daysAdded = 0;
        do {
          nextDate.add(1, "day");
          daysAdded++;
        } while (!schedule.days_of_week.includes(nextDate.day()) && daysAdded < 7);
      } else {
        nextDate.add(1, "week");
      }
      return nextDate;
    case "monthly":
      if (schedule.date_of_month) {
        nextDate.add(1, "month").date(schedule.date_of_month);
      } else if (schedule.day_of_month != null && schedule.week_of_month) {
        // Count weeks from the first day of the month. moment's .day(n) moves within the
        // current Sunday-Saturday week, which can land in the previous month. day_of_month
        // is a weekday (0 = Sunday), so compare with null rather than relying on truthiness.
        nextDate.add(1, "month").startOf("month");
        const targetMonth = nextDate.month();
        nextDate.add((schedule.day_of_month - nextDate.day() + 7) % 7, "days");
        nextDate.add(schedule.week_of_month - 1, "weeks");
        // Week 5 ("last") past the end of the month means the last one in the month
        if (nextDate.month() !== targetMonth) nextDate.subtract(1, "week");
      } else {
        nextDate.add(1, "month");
      }
      return nextDate;
    case "yearly":
      return nextDate.add(1, "year");
    case "every_x_days":
      return nextDate.add(schedule.interval_days || 1, "days");
    case "every_x_weeks":
      return nextDate.add(schedule.interval_weeks || 1, "weeks");
    case "every_x_months":
      return nextDate.add(schedule.interval_months || 1, "months");
    default:
      throw new Error(`Invalid schedule type: ${schedule.schedule_type}`);
  }
}


export function calculateNextEndDates(schedule: IRecurringSchedule, lastEndDate: moment.Moment, count: number): moment.Moment[] {
  const endDates: moment.Moment[] = [];
  let currentDate = moment(lastEndDate);

  for (let i = 0; i < count; i++) {
    currentDate = calculateNextEndDate(schedule, currentDate);
    endDates.push(moment(currentDate));
  }

  return endDates;
}

export function megabytesToBytes(megabytes: number): number {
  return megabytes * 1024 * 1024; // 1 MB = 1024 KB = 1024 * 1024 bytes
}
