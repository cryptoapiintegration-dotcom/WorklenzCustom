import express from "express";
import { publicConfigHandler } from "../shared/public-config";

// Mounted in app.ts BEFORE the session-guarded /api/v1 router, so it works without login.
const publicConfigRouter = express.Router();

publicConfigRouter.get("/config", publicConfigHandler);

export default publicConfigRouter;
