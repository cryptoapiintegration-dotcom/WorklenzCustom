import express from "express";

import NotificationController from "../../controllers/notification-controller";
import safeControllerFunction from "../../shared/safe-controller-function";

const notificationsApiRouter = express.Router();

notificationsApiRouter.get("/", safeControllerFunction(NotificationController.get));
notificationsApiRouter.get("/unread-count", safeControllerFunction(NotificationController.getUnreadCount));
notificationsApiRouter.get("/activity", safeControllerFunction(NotificationController.getActivity));
notificationsApiRouter.get("/activity/unread-count", safeControllerFunction(NotificationController.getActivityUnreadCount));
notificationsApiRouter.delete("/:id", safeControllerFunction(NotificationController.delete));
notificationsApiRouter.put("/read-all", safeControllerFunction(NotificationController.readAll));
notificationsApiRouter.put("/:id", safeControllerFunction(NotificationController.update));
notificationsApiRouter.put("/:id/unread", safeControllerFunction(NotificationController.unread));

export default notificationsApiRouter;
