import express, { NextFunction, Request, RequestHandler, Response } from "express";
import path from "path";

// Uploads are user content served from the app origin: no script may run in them,
// and only the app itself may frame them (PDF preview).
export const STORAGE_CSP = "script-src 'none'; frame-ancestors 'self'";

/** Serves the files of the local storage provider with headers that replace the app policy. */
export default function localStorageStatic(): RequestHandler[] {
  const headers = (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Content-Security-Policy", STORAGE_CSP);
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    // Files are keyed by a real extension, so express.static sets a correct
    // Content-Type; stop browsers from sniffing a different one.
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  };

  return [headers, express.static(path.join(process.cwd(), "storage"), { index: false })];
}
