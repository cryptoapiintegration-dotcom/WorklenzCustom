import {NextFunction} from "express";

import {IWorkLenzRequest} from "../../interfaces/worklenz-request";
import {IWorkLenzResponse} from "../../interfaces/worklenz-response";
import {ServerResponse} from "../../models/server-response";
import {
  MAX_TASK_NAME_LENGTH,
  validateAndSanitizeTaskDescription,
} from "../../shared/task-input-validation";
import {checkAttachmentFileName} from "./task-comment-attachment-validator";
import {getRandomColorCode, sanitizePlainText, toMinutes, toRound} from "../../shared/utils";

export default function (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction): IWorkLenzResponse | void {
  const {name, assignees, project_id, labels} = req.body;
  if (!name?.trim()?.length)
    return res.status(200).send(new ServerResponse(false, null, "Name is required"));

  if (!project_id)
    return res.status(200).send(new ServerResponse(false, null, "Project is required"));

  // One blocked file rejects the whole request, so no task is created without it.
  const attachments = req.body.attachments_raw;
  if (attachments) {
    if (!Array.isArray(attachments))
      return res.status(200).send(new ServerResponse(false, null, "Invalid attachments"));

    for (const attachment of attachments) {
      const rejection = checkAttachmentFileName(attachment?.file_name);
      if (rejection) return res.status(200).send(rejection);
    }
  }

  req.body.total_hours = isNaN(+req.body.total_hours) || req.body.total_hours > 1000 ? 0 : toRound(req.body.total_hours);
  req.body.total_minutes = isNaN(+req.body.total_minutes) || req.body.total_minutes > 1000 ? 0 : toRound(req.body.total_minutes);

  req.body.assignees = Array.isArray(assignees) ? assignees : [];
  req.body.labels = Array.isArray(labels) ? labels : [];

  req.body.reporter_id = req.user?.id || null;
  req.body.total_minutes = toMinutes(req.body.total_hours, req.body.total_minutes);
  req.body.team_id = req.user?.team_id || null;

  req.body.inline = req.query.inline || false;

  const labelsJson = [];
  for (const label of req.body.labels) {
    labelsJson.push({
      name: label,
      color: getRandomColorCode()
    });
  }

  req.body.labels = labelsJson;

  const descResult = validateAndSanitizeTaskDescription(req.body.description, req.body.format);
  if (!descResult.ok)
    return res.status(200).send(new ServerResponse(false, null, descResult.error));
  if (req.body.description !== undefined) {
    req.body.description = descResult.value;
  }

  if (req.body.name.length > MAX_TASK_NAME_LENGTH)
    return res.status(200).send(new ServerResponse(false, null, "Task name length exceeded!"));

  req.body.name = sanitizePlainText(req.body.name);

  return next();
}
