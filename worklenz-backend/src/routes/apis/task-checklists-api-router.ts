import express from "express";

import { NextFunction } from "express";
import TaskChecklistsController from "../../controllers/task-checklists-controller";
import { IWorkLenzRequest } from "../../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../../interfaces/worklenz-response";
import { ServerResponse } from "../../models/server-response";
import { isValidUuid } from "../../shared/validation-helpers";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import verifyTaskAccess, {
  verifyNonGuestTaskAccess,
  verifyTaskAccessViaChecklist,
  verifyTaskAccessViaChecklistItem,
  verifyTaskRolePermission,
} from "../../middlewares/verify-task-access";
import { PROJECT_ROLE_PERMISSIONS } from "../../shared/organization-permissions";
import safeControllerFunction from "../../shared/safe-controller-function";

const taskChecklistsApiRouter = express.Router();

const validateTaskIdBody = (
  req: IWorkLenzRequest,
  res: IWorkLenzResponse,
  next: NextFunction
) => {
  if (!isValidUuid(req.body?.task_id)) {
    return res.status(400).send(new ServerResponse(false, null, "Invalid task ID"));
  }
  return next();
};

// Статичные пути должны идти до параметризованных :id / :taskId
taskChecklistsApiRouter.post(
  "/",
  validateTaskIdBody,
  verifyTaskAccess("body", "task_id"),
  verifyNonGuestTaskAccess("body", "task_id", PROJECT_ROLE_PERMISSIONS.EDIT_TASKS),
  verifyTaskRolePermission("body", "task_id", PROJECT_ROLE_PERMISSIONS.EDIT_TASKS),
  safeControllerFunction(TaskChecklistsController.createChecklist)
);

taskChecklistsApiRouter.put(
  "/reorder",
  validateTaskIdBody,
  verifyTaskAccess("body", "task_id"),
  verifyNonGuestTaskAccess("body", "task_id", PROJECT_ROLE_PERMISSIONS.EDIT_TASKS),
  verifyTaskRolePermission("body", "task_id", PROJECT_ROLE_PERMISSIONS.EDIT_TASKS),
  safeControllerFunction(TaskChecklistsController.reorderChecklists)
);

taskChecklistsApiRouter.put(
  "/items/:itemId",
  verifyTaskAccessViaChecklistItem("params", "itemId"),
  safeControllerFunction(TaskChecklistsController.updateItem)
);

taskChecklistsApiRouter.patch(
  "/items/:itemId",
  verifyTaskAccessViaChecklistItem("params", "itemId"),
  safeControllerFunction(TaskChecklistsController.updateItem)
);

taskChecklistsApiRouter.delete(
  "/items/:itemId",
  verifyTaskAccessViaChecklistItem("params", "itemId"),
  safeControllerFunction(TaskChecklistsController.deleteItem)
);

taskChecklistsApiRouter.post(
  "/:checklistId/items",
  verifyTaskAccessViaChecklist("params", "checklistId"),
  safeControllerFunction(TaskChecklistsController.createItem)
);

taskChecklistsApiRouter.put(
  "/:checklistId/items/reorder",
  verifyTaskAccessViaChecklist("params", "checklistId"),
  safeControllerFunction(TaskChecklistsController.reorderItems)
);

const validateTaskIdParam = (
  req: IWorkLenzRequest,
  res: IWorkLenzResponse,
  next: NextFunction
) => {
  if (!isValidUuid(req.params.taskId)) {
    return res.status(400).send(new ServerResponse(false, null, "Invalid task ID"));
  }
  return next();
};

taskChecklistsApiRouter.get(
  "/:taskId",
  validateTaskIdParam,
  verifyTaskAccess("params", "taskId"),
  safeControllerFunction(TaskChecklistsController.getByTaskId)
);

taskChecklistsApiRouter.put(
  "/:id",
  idParamValidator,
  verifyTaskAccessViaChecklist("params", "id"),
  safeControllerFunction(TaskChecklistsController.updateChecklist)
);

taskChecklistsApiRouter.patch(
  "/:id",
  idParamValidator,
  verifyTaskAccessViaChecklist("params", "id"),
  safeControllerFunction(TaskChecklistsController.updateChecklist)
);

taskChecklistsApiRouter.delete(
  "/:id",
  idParamValidator,
  verifyTaskAccessViaChecklist("params", "id"),
  safeControllerFunction(TaskChecklistsController.deleteChecklist)
);

export default taskChecklistsApiRouter;
