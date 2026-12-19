import { z } from "zod";
import { markdownToSafeHtml } from "../../shared/markdown";
import { hasVisibleCommentContent } from "../../shared/utils";
import { defineTool, idempotencyKeySchema, ToolInputError } from "./types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ICreatedComment {
  id?: string;
  content?: string;
}

export const addComment = defineTool({
  name: "add_comment",
  scope: "write",
  title: "Add comment",
  description:
    "Adds a comment to a task (supports GFM Markdown, converted to sanitized HTML). The comment is posted as the connected user. " +
    "Pass the task id and the comment text (max 2000 characters). " +
    "Guests cannot comment.",
  inputSchema: {
    task_id: z.string().uuid().describe("The task to comment on."),
    content: z.string().min(1).max(2000).describe("The comment text (supports GFM Markdown, converted to sanitized HTML)."),
    idempotency_key: idempotencyKeySchema,
  },
  run: async ({ api }, args) => {
    const { task_id, content } = args;
    if (!UUID_RE.test(task_id)) throw new ToolInputError("task_id must be a valid UUID.");
    if (!content.trim()) throw new ToolInputError("content must not be empty.");
    const sanitized = markdownToSafeHtml(content, "comment");
    if (!hasVisibleCommentContent(sanitized)) {
      throw new ToolInputError("content must not be empty after sanitization.");
    }

    const result = await api.post<ICreatedComment>("/api/v1/task-comments", {
      task_id,
      content,
      format: "markdown",
      mentions: [],
      attachments: [],
    });

    return {
      data: {
        task_id,
        comment_id: result?.id ?? null,
        content: result?.content ?? sanitized,
      },
      targetIds: [task_id],
    };
  },
});
