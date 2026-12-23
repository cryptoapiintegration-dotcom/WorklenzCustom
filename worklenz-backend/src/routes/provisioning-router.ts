import express, { NextFunction, Request, Response } from "express";
import createHttpError from "http-errors";
import ProvisioningController from "../controllers/provisioning-controller";
import {
  createProvisioningRateLimiter,
  provisioningAvailability,
  provisioningMasterKeyAuth,
} from "../middlewares/provisioning-master-key";
import { ServerResponse } from "../models/server-response";
import { log_error } from "../shared/utils";

/**
 * Master-key protected provisioning API, mounted at /api/v1/admin/provisioning.
 *
 * It is mounted in app.ts before the session, CSRF and isLoggedIn middleware: it has no cookie session, and
 * the master key travels in a header, which a cross-site form cannot set.
 */
export const createProvisioningRouter = (
  rateLimiter: express.RequestHandler = createProvisioningRateLimiter(),
): express.Router => {
  const router = express.Router();

  // Order matters: disabled -> 503, then the per-IP limit (failed attempts count), then the key check.
  router.use(provisioningAvailability);
  router.use(rateLimiter);
  router.use(provisioningMasterKeyAuth);

  router.post("/workspaces", (req: Request, res: Response, next: NextFunction) => {
    ProvisioningController.createWorkspace(req, res).catch(next);
  });

  router.post("/users", (req: Request, res: Response, next: NextFunction) => {
    ProvisioningController.createUser(req, res).catch(next);
  });

  router.post("/tokens", (req: Request, res: Response, next: NextFunction) => {
    ProvisioningController.createToken(req, res).catch(next);
  });

  router.use((_req: Request, _res: Response, next: NextFunction) => next(createHttpError(404, "Not found")));

  // Terminates every error here so nothing under the prefix falls through to the session-based app.
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = createHttpError.isHttpError(err) ? err.statusCode : 500;
    if (status >= 500) log_error(err);
    const message = createHttpError.isHttpError(err) && status < 500 ? err.message : "Internal Server Error";
    return res.status(status).send(new ServerResponse(false, null, message));
  });

  return router;
};

export default createProvisioningRouter();
