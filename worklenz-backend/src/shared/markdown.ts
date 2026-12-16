import { marked } from "marked";
import { sanitizeCommentContent, sanitizeRichTextDescription } from "./utils";

export type MarkdownTarget = "description" | "comment";

/**
 * Конвертирует GFM Markdown в санитизированный HTML для описания задачи или комментария.
 */
export function markdownToSafeHtml(
  markdown: string | null | undefined,
  target: MarkdownTarget = "description"
): string {
  const trimmed = typeof markdown === "string" ? markdown.trim() : "";
  if (!trimmed) return "";

  const rendered = marked.parse(trimmed, { gfm: true, breaks: true });
  const rawHtml = typeof rendered === "string" ? rendered.trim() : trimmed;

  return target === "comment"
    ? sanitizeCommentContent(rawHtml)
    : sanitizeRichTextDescription(rawHtml);
}
