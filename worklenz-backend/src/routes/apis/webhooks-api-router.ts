import express from "express";
import WebhooksController from "../../controllers/webhooks-controller";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import teamOwnerOrAdminValidator from "../../middlewares/validators/team-owner-or-admin-validator";
import safeControllerFunction from "../../shared/safe-controller-function";

const webhooksApiRouter = express.Router();

webhooksApiRouter.use(teamOwnerOrAdminValidator);

webhooksApiRouter.get("/events", safeControllerFunction(WebhooksController.listEvents));
webhooksApiRouter.get("/tokens", safeControllerFunction(WebhooksController.listTokens));
webhooksApiRouter.get("/tokens/accounts", safeControllerFunction(WebhooksController.listTokenAccounts));
webhooksApiRouter.post("/tokens", safeControllerFunction(WebhooksController.createToken));
webhooksApiRouter.post("/tokens/:id/rotate", idParamValidator, safeControllerFunction(WebhooksController.rotateToken));
webhooksApiRouter.delete("/tokens/:id", idParamValidator, safeControllerFunction(WebhooksController.revokeToken));
webhooksApiRouter.get("/", safeControllerFunction(WebhooksController.list));
webhooksApiRouter.post("/", safeControllerFunction(WebhooksController.create));
webhooksApiRouter.get("/:id", idParamValidator, safeControllerFunction(WebhooksController.getById));
webhooksApiRouter.put("/:id", idParamValidator, safeControllerFunction(WebhooksController.update));
webhooksApiRouter.patch("/:id", idParamValidator, safeControllerFunction(WebhooksController.update));
webhooksApiRouter.delete("/:id", idParamValidator, safeControllerFunction(WebhooksController.remove));
webhooksApiRouter.post("/:id/rotate-secret", idParamValidator, safeControllerFunction(WebhooksController.rotateSecret));
webhooksApiRouter.post("/:id/ping", idParamValidator, safeControllerFunction(WebhooksController.ping));
webhooksApiRouter.get("/:id/deliveries", idParamValidator, safeControllerFunction(WebhooksController.listDeliveries));

export default webhooksApiRouter;
