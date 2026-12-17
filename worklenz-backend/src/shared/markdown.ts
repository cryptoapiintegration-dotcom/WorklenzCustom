import { marked } from "marked";
import { sanitizeCommentContent, sanitizeRichTextDescription } from "./utils";

export type MarkdownTarget = "description" | "comment";

const gfmRenderer = new marked.Renderer();
const baseList = gfmRenderer.list.bind(gfmRenderer);
const baseListItem = gfmRenderer.listitem.bind(gfmRenderer);

gfmRenderer.list = (body: string, ordered: boolean, start: number) => {
  if (!ordered && body.includes('data-type="taskItem"')) {
    return `<ul data-type="taskList">\n${body}</ul>\n`;
  }
  return baseList(body, ordered, start);
};

gfmRenderer.listitem = (text: string, task: boolean, checked: boolean) => {
  if (task) {
    return `<li data-type="taskItem" data-checked="${checked ? "true" : "false"}">${text}</li>\n`;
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
