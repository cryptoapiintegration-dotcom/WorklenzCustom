import { NextFunction } from "express";

import { IWorkLenzRequest } from "../../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../../interfaces/worklenz-response";
import { ServerResponse } from "../../models/server-response";
import { getFreePlanSettings, getUsedStorage } from "../../shared/paddle-utils";
import { isSafeFileName } from "../../shared/upload-content";
import { megabytesToBytes } from "../../shared/utils";

// Dangerous file extensions that should never be uploaded
const BLOCKED_EXTENSIONS = [
  'exe', 'bat', 'cmd', 'com', 'pif', 'scr', 'vbs', 'js', 'jar',
  'app', 'deb', 'rpm', 'dmg', 'pkg', 'sh', 'ps1', 'dll', 'msi',
  'hta', 'cpl', 'msc', 'vb', 'wsf', 'wsh', 'scf', 'lnk', 'inf'
];

export default async function (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction): Promise<IWorkLenzResponse | void> {
  const { file, file_name, project_id, size } = req.body;

  if (!file || !file_name || !project_id || !size)
    return res.status(200).send(new ServerResponse(false, null, "Upload failed"));

  if (size > 5.243e+7)
    return res.status(200).send(new ServerResponse(false, null, "Max file size for attachments is 50 MB.").withTitle("Upload failed!"));

  if (req.user?.subscription_status === "free" && req.user?.owner_id) {
    const limits = await getFreePlanSettings();

    const usedStorage = await getUsedStorage(req.user?.owner_id);
    if ((parseInt(usedStorage) + size) > megabytesToBytes(parseInt(limits.free_tier_storage))) {
      return res.status(200).send(new ServerResponse(false, [], `Sorry, the free plan cannot exceed ${limits.free_tier_storage}MB of storage.`));
    }
  }

  if (!isSafeFileName(file_name))
    return res.status(200).send(new ServerResponse(false, null, "Attachment file name is not allowed.").withTitle("Upload blocked!"));

  // Extract and validate file extension
  const fileExtension = file_name.split(".").pop()?.toLowerCase() || '';
  req.body.type = fileExtension;

  // Security: Block dangerous file types that could execute code
  if (BLOCKED_EXTENSIONS.includes(fileExtension)) {
    return res.status(200).send(
      new ServerResponse(false, null, `File type .${fileExtension} is not allowed for security reasons.`)
        .withTitle("Upload blocked!")
    );
  }

  req.body.task_id = req.body.task_id || null;

  return next();
}
