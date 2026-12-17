import { markdownToSafeHtml } from "./markdown";
import { sanitizeRichTextDescription } from "./utils";

export const MAX_TASK_NAME_LENGTH = 100;
export const MAX_TASK_DESCRIPTION_LENGTH = 4000;

export type TaskDescriptionValidationResult =
  | { ok: true; value: string | null | undefined }
  | { ok: false; error: string };

/**
 * Валидирует формат и описание задачи, а затем санитизирует HTML/Markdown.
 */
export function validateAndSanitizeTaskDescription(
  description: unknown,
  format: unknown
): TaskDescriptionValidationResult {
  if (format !== undefined && format !== "html" && format !== "markdown") {
    return { ok: false, error: "Invalid format" };
  }

  if (description === undefined || description === null) {
    return { ok: true, value: description };
  }

  if (typeof description !== "string" || description.length > MAX_TASK_DESCRIPTION_LENGTH) {
    return { ok: false, error: "Task description length exceeded!" };
  }

  if (!description) {
    return { ok: true, value: "" };
  }

  const sanitized =
    format === "markdown"
      ? markdownToSafeHtml(description, "description")
      : sanitizeRichTextDescription(description);

  return { ok: true, value: sanitized };
}
