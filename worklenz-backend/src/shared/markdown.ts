import { marked } from "marked";
import { sanitizeCommentContent, sanitizeRichTextDescription } from "./utils";

export type MarkdownTarget = "description" | "comment";

interface DirectListItem {
  html: string;
  isTask: boolean;
}

const LI_TAG_RE = /<\/?li(?=\s|>)[^>]*>/gi;
const LIST_TAG_RE = /<\/?(?:ul|ol)(?=\s|>)[^>]*>/gi;
const LEADING_MARKED_CHECKBOX_RE = /^(<p>)?\s*<input\b[^>]*\btype=["']?checkbox["']?[^>]*>\s*/i;

/**
 * Разбирает тело списка на прямые дочерние `<li>`, отслеживая вложенность `<li>`,
 * чтобы не задевать вложенные списки и `<span data-type="taskItem">` внутри текста.
 */
function splitDirectListItems(body: string): DirectListItem[] | null {
  const items: DirectListItem[] = [];
  LI_TAG_RE.lastIndex = 0;
  let depth = 0;
  let itemStart = -1;
  let openTag = "";
  let match: RegExpExecArray | null;

  while ((match = LI_TAG_RE.exec(body)) !== null) {
    const [tag] = match;
    const isClosing = tag.startsWith("</");
    if (!isClosing) {
      if (depth === 0) {
        itemStart = match.index;
        openTag = tag;
      }
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0 && itemStart !== -1) {
        items.push({
          html: body.slice(itemStart, match.index + tag.length),
          isTask: /\bdata-type=["']taskItem["']/i.test(openTag),
        });
        itemStart = -1;
        openTag = "";
      }
    }
  }

  if (depth !== 0 || items.length === 0) {
    return null;
  }

  return items;
}

/**
 * Отделяет инлайн/параграфный контент пункта задачи от вложенных `<ul>`/`<ol>`.
 */
function splitTaskItemBody(html: string): { contentHtml: string; nestedListsHtml: string } {
  const withoutCheckbox = html.replace(LEADING_MARKED_CHECKBOX_RE, "$1");
  const contentParts: string[] = [];
  const nestedLists: string[] = [];

  LIST_TAG_RE.lastIndex = 0;
  let listDepth = 0;
  let listStart = -1;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = LIST_TAG_RE.exec(withoutCheckbox)) !== null) {
    const [tag] = match;
    const isClosing = tag.startsWith("</");
    if (!isClosing) {
      if (listDepth === 0) {
        contentParts.push(withoutCheckbox.slice(cursor, match.index));
        listStart = match.index;
      }
      listDepth += 1;
    } else if (listDepth > 0) {
      listDepth -= 1;
      if (listDepth === 0 && listStart !== -1) {
        nestedLists.push(withoutCheckbox.slice(listStart, match.index + tag.length));
        cursor = match.index + tag.length;
        listStart = -1;
      }
    }
  }

  if (listDepth !== 0 && listStart !== -1) {
    contentParts.push(withoutCheckbox.slice(listStart));
  } else {
    contentParts.push(withoutCheckbox.slice(cursor));
  }

  const trimmedContent = contentParts.join("").trim();
  const contentHtml = !trimmedContent
    ? "<p></p>"
    : /^<p(?=\s|>)[^>]*>/i.test(trimmedContent) && /<\/p>$/i.test(trimmedContent)
      ? trimmedContent
      : `<p>${trimmedContent}</p>`;

  return {
    contentHtml,
    nestedListsHtml: nestedLists.join(""),
  };
}

const gfmRenderer = new marked.Renderer();
const baseList = gfmRenderer.list.bind(gfmRenderer);
const baseListItem = gfmRenderer.listitem.bind(gfmRenderer);

gfmRenderer.list = (body: string, ordered: boolean, start: number) => {
  const items = splitDirectListItems(body);
  if (!items || !items.some((item) => item.isTask)) {
    return baseList(body, ordered, start);
  }

  const groups: Array<{ isTask: boolean; items: string[] }> = [];
  for (const item of items) {
    const lastGroup = groups[groups.length - 1];
    if (!lastGroup || lastGroup.isTask !== item.isTask) {
      groups.push({ isTask: item.isTask, items: [item.html] });
    } else {
      lastGroup.items.push(item.html);
    }
  }

  return groups
    .map((group) => {
      const groupBody = `${group.items.join("\n")}\n`;
      return group.isTask
        ? `<ul class="rich-task-list" data-type="taskList">\n${groupBody}</ul>\n`
        : baseList(groupBody, ordered, start);
    })
    .join("");
};

gfmRenderer.listitem = (text: string, task: boolean, checked: boolean) => {
  if (task) {
    const { contentHtml, nestedListsHtml } = splitTaskItemBody(text);
    const liClass = checked ? "rich-task-item is-checked" : "rich-task-item";
    const checkedAttr = checked ? " checked=\"checked\"" : "";
    return (
      `<li class="${liClass}" data-type="taskItem" data-checked="${checked ? "true" : "false"}">` +
      `<label contenteditable="false"><input type="checkbox" disabled${checkedAttr}></label>` +
      `<div class="rich-task-item-content">${contentHtml}${nestedListsHtml}</div>` +
      `</li>\n`
    );
  }
  return baseListItem(text, task, checked);
};

/**
 * Конвертирует GFM Markdown в санитизированный HTML для описания задачи или комментария.
 */
export function markdownToSafeHtml(
  markdown: string | null | undefined,
  target: MarkdownTarget = "description"
): string {
  const trimmed = typeof markdown === "string" ? markdown.trim() : "";
  if (!trimmed) return "";

  const rawHtml = marked.parse(trimmed, {
    gfm: true,
    breaks: true,
    async: false,
    renderer: gfmRenderer,
  }).trim();

  return target === "comment"
    ? sanitizeCommentContent(rawHtml)
    : sanitizeRichTextDescription(rawHtml);
}
