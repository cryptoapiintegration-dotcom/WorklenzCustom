import { NextFunction } from "express";
import { lookup } from "mime-types";

import { IWorkLenzRequest } from "../../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../../interfaces/worklenz-response";
import { ServerResponse } from "../../models/server-response";
import { isSafeFileName } from "../../shared/upload-content";
import { sanitizeSVG } from "../../shared/utils";

// Dangerous file extensions that should never be uploaded
const BLOCKED_EXTENSIONS = [
  'exe', 'bat', 'cmd', 'com', 'pif', 'scr', 'vbs', 'js', 'jar',
  'app', 'deb', 'rpm', 'dmg', 'pkg', 'sh', 'ps1', 'dll', 'msi',
  'hta', 'cpl', 'msc', 'vb', 'wsf', 'wsh', 'scf', 'lnk', 'inf',
  // Served as scripts or unsanitized HTML
  'mjs', 'ecma', 'shtml', 'xhtml', 'xht'
];

// File extensions that require special handling/sanitization
const SANITIZE_REQUIRED = ['svg', 'xml', 'html', 'htm'];

// Not application/octet-stream: SeaweedFS replaces it with a guess from the key extension.
const OPAQUE_TYPE = "binary/octet-stream";

/**
 * Object storage serves the Content-Type it was given, so it must follow the
 * checked extension and not the data URL sent by the client.
 */
function storedContentType(extension: string): string {
  const type = lookup(`file.${extension}`) || OPAQUE_TYPE;
  // Browsers run scripts embedded in XML documents; text/mathml is markup of the same family.
  return /[/+]xml$|\/mathml$/.test(type) ? OPAQUE_TYPE : type;
}

/** The file name and blocked type check. Returns the rejection to send, or null. */
export function checkAttachmentFileName(fileName: unknown): ServerResponse<null> | null {
  if (!fileName) {
    return new ServerResponse(false, null, "Attachment file name is required!");
  }

  if (!isSafeFileName(fileName)) {
    return new ServerResponse(false, null, "Attachment file name is not allowed.")
      .withTitle("Upload blocked!");
  }

  // Extract and validate file extension
  const fileExtension = fileName.split(".").pop()?.toLowerCase() || '';

  // Security: Block dangerous file types that could execute code
  if (BLOCKED_EXTENSIONS.includes(fileExtension)) {
    return new ServerResponse(false, null, `File type .${fileExtension} is not allowed for security reasons.`)
      .withTitle("Upload blocked!");
  }

  return null;
}

/**
 * Rejects dangerous file types and sanitizes markup files in place.
 * Returns the rejection to send, or null when every file is acceptable.
 */
export function checkAttachmentFiles(attachments: any[]): ServerResponse<null> | null {
  for (const attachment of attachments) {
    const rejection = checkAttachmentFileName(attachment?.file_name);
    if (rejection) return rejection;

    const fileExtension = attachment.file_name.split(".").pop()?.toLowerCase() || '';

    // Security: Sanitize SVG/XML/HTML files to remove potentially malicious scripts
    if (SANITIZE_REQUIRED.includes(fileExtension)) {
      try {
        // Decode base64 file content
        const base64Data = attachment.file.replace(/^data:.*;base64,/, '');
        const fileContent = Buffer.from(base64Data, 'base64').toString('utf-8');

        // Sanitize the content
        const sanitizedContent = sanitizeSVG(fileContent);

        // Re-encode to base64
        const sanitizedBase64 = Buffer.from(sanitizedContent, 'utf-8').toString('base64');
        attachment.file = `data:image/svg+xml;base64,${sanitizedBase64}`;
      } catch (error) {
        return new ServerResponse(false, null, `Failed to sanitize ${fileExtension.toUpperCase()} file. The file may be corrupted or contain invalid content.`)
          .withTitle("Upload failed!");
      }
    } else if (typeof attachment.file === "string") {
      // Rebuilt for any prefix: the uploader reads the type from whatever precedes the data.
      const payload = attachment.file.slice(attachment.file.indexOf(",") + 1);
      attachment.file = `data:${storedContentType(fileExtension)};base64,${payload}`;
    }
  }

  return null;
}

export default function (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction): IWorkLenzResponse | void {
  const { attachments, task_id } = req.body;

  if (attachments.length === 0)
    return res.status(200).send(new ServerResponse(false, null, "Attachments are required!"));

  if (!task_id)
    return res.status(200).send(new ServerResponse(false, null, "Task ID is required!"));

  // Security: Validate and sanitize each attachment
  const rejection = checkAttachmentFiles(attachments);
  if (rejection)
    return res.status(200).send(rejection);

  return next();
}
