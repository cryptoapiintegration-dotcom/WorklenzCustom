import {NextFunction, Request, Response} from "express";

import {ServerResponse} from "../../models/server-response";
import {isValidateEmail, sanitizePlainText} from "../../shared/utils";

export default function (req: Request, res: Response, next: NextFunction) {
  const {name, email, team_name} = req.body;

  if (!name) return res.status(200).send(new ServerResponse(false, null, "Name is required"));
  if (typeof email !== "string" || !email.trim()) return res.status(200).send(new ServerResponse(false, null, "Email is required"));
  if (!isValidateEmail(email.trim())) return res.status(200).send(new ServerResponse(false, null, "Invalid email address"));

  // Automatically convert email to lowercase for consistent storage
  req.body.email = email.trim().toLowerCase();

  // Only set team_name from name if team_name is not provided
  req.body.team_name = sanitizePlainText(team_name || name).trim();

  return next();
}
