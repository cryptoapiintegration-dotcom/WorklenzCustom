import {NextFunction} from "express";

import {IWorkLenzRequest} from "../../interfaces/worklenz-request";
import {IWorkLenzResponse} from "../../interfaces/worklenz-response";
import {ServerResponse} from "../../models/server-response";
import {
  MAX_TASK_NAME_LENGTH,
  validateAndSanitizeTaskDescription,
} from "../../shared/task-input-validation";
import {sanitizePlainText} from "../../shared/utils";

export default function (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction): IWorkLenzResponse | void {
  const {name, project_id} = req.body;
  if (typeof name !== "string" || !name.trim().length)
    return res.status(200).send(new ServerResponse(false, null, "Name is required"));
  if (name.length > MAX_TASK_NAME_LENGTH)
    return res.status(200).send(new ServerResponse(false, null, "Task name length exceeded!"));
  if (!project_id)
    return res.status(200).send(new ServerResponse(false, null, "Project is required"));

  const descResult = validateAndSanitizeTaskDescription(req.body.description, req.body.format);
  if (!descResult.ok)
    return res.status(200).send(new ServerResponse(false, null, descResult.error));
  if (req.body.description !== undefined) {
    req.body.description = descResult.value;
  }

  req.body.name = sanitizePlainText(name);

  return next();
}
