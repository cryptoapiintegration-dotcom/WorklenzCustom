import express from "express";
import ClientsController from "../../controllers/clients-controller";
import SlackController from "../../controllers/slack-controller";
import DigestPreferencesController from "../../controllers/digest-preferences-controller";
import safeControllerFunction from "../../shared/safe-controller-function";
import { getPublicConfig } from "../../shared/public-config";

const public_router = express.Router();

public_router.post("/new-subscriber", safeControllerFunction(ClientsController.addSubscriber));
public_router.get("/health", (req, res) => {
    res.status(200).json({ status: "ok" });
});

// Legacy flat-JSON mount of the shared public config, reachable as /public/config. The wrapped
// ServerResponse variant lives in routes/public-config-router.ts (/api/v1/public/config).
public_router.get("/config", (req, res) => {
    res.set("Cache-Control", "no-store");
    res.status(200).json(getPublicConfig());
});

// Slack OAuth callback (public - no authentication required)
public_router.get("/slack/oauth/callback", safeControllerFunction(SlackController.oauthCallback));

// Digest email unsubscribe (public - no authentication required)
public_router.get("/digest/unsubscribe", DigestPreferencesController.unsubscribe);

export default public_router;
