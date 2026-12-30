import {NextFunction} from "express";

import {IWorkLenzRequest} from "../../interfaces/worklenz-request";
import {IWorkLenzResponse} from "../../interfaces/worklenz-response";
import {ServerResponse} from "../../models/server-response";
import {markdownToSafeHtml} from "../../shared/markdown";
import {hasVisibleCommentContent, sanitizeCommentContent} from "../../shared/utils";
import {checkAttachmentFiles} from "./task-comment-attachment-validator";

/**
 * Validates and sanitizes task comment input to prevent XSS attacks
 */
export default function (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction): IWorkLenzResponse | void {
  const {content, task_id, format} = req.body;
  
  if (!task_id)
    return res.status(200).send(new ServerResponse(false, null, "Unable to create comment"));

  if (format !== undefined && format !== "html" && format !== "markdown")
    return res.status(200).send(new ServerResponse(false, null, "Invalid format"));

  const hasAttachments = Array.isArray(req.body.attachments) && req.body.attachments.length > 0;
  const isCreate = req.method === "POST";

  // Omitted and null mean "no attachments". Any other non-array would lose the file on create.
  if (isCreate && !Array.isArray(req.body.attachments ?? []))
    return res.status(200).send(new ServerResponse(false, null, "Invalid attachments"));

  if (isCreate) {
    const rejection = checkAttachmentFiles(req.body.attachments ?? []);
    if (rejection)
      return res.status(200).send(rejection);
  }

  if (content !== undefined && content !== null) {
    if (typeof content !== "string") {
      return res.status(200).send(new ServerResponse(false, null, "Invalid content"));
    }

    if (content) {
      if (Array.from(content).length > 5000) {
        return res.status(200).send(new ServerResponse(false, null, "Message length exceeded"));
      }

      const sanitized =
        format === "markdown"
          ? markdownToSafeHtml(content, "comment")
          : sanitizeCommentContent(content);

      if (Array.from(sanitized).length > 5000) {
        return res.status(200).send(new ServerResponse(false, null, "Message length exceeded"));
      }

      // Не пропускаем пустой после санитизации ввод (включая пустые HTML-обёртки), если нет вложений.
      if (!hasVisibleCommentContent(sanitized) && !hasAttachments) {
        return res.status(200).send(new ServerResponse(false, null, "Comment content must not be empty"));
      }

      req.body.content = sanitized;
    } else if (isCreate && !hasAttachments) {
      return res.status(200).send(new ServerResponse(false, null, "Comment content must not be empty"));
    }
  } else if (isCreate && !hasAttachments) {
    return res.status(200).send(new ServerResponse(false, null, "Comment content must not be empty"));
  }

  req.body.mentions = Array.isArray(req.body.mentions)
    ? req.body.mentions
    : [];

  return next();
}
