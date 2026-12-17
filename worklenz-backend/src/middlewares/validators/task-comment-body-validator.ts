import {NextFunction} from "express";

import {IWorkLenzRequest} from "../../interfaces/worklenz-request";
import {IWorkLenzResponse} from "../../interfaces/worklenz-response";
import {ServerResponse} from "../../models/server-response";
import {markdownToSafeHtml} from "../../shared/markdown";
import {sanitizeCommentContent} from "../../shared/utils";

/**
 * Validates and sanitizes task comment input to prevent XSS attacks
 */
export default function (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction): IWorkLenzResponse | void {
  const {content, task_id, format} = req.body;
  
  if (!task_id)
    return res.status(200).send(new ServerResponse(false, null, "Unable to create comment"));

  if (format !== undefined && format !== "html" && format !== "markdown")
    return res.status(200).send(new ServerResponse(false, null, "Invalid format"));
  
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

      req.body.content = sanitized;
    }
  }

  req.body.mentions = Array.isArray(req.body.mentions)
    ? req.body.mentions
    : [];

  return next();
}
