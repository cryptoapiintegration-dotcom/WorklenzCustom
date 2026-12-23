import express from "express";
import { isSimplifiedUiEnabled } from "../shared/simplified-ui";

export interface IPublicConfig {
  simplified_ui: boolean;
}

/** Builds the public, non-sensitive instance configuration. Extend with new fields here. */
export function getPublicConfig(): IPublicConfig {
  return {
    simplified_ui: isSimplifiedUiEnabled(),
  };
}

/**
 * Unauthenticated, read-only instance configuration. Must be mounted before
 * the authenticated `/api/v1` router. Never add secrets or per-user data here.
 */
const publicConfigRouter = express.Router();

publicConfigRouter.get("/config", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.status(200).json(getPublicConfig());
});

export default publicConfigRouter;
