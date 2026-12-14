import express from "express";

import TaskChecklistsController from "../../controllers/task-checklists-controller";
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

// Статичные пути должны идти до параметризованных :id / :taskId
taskChecklistsApiRouter.post(
  "/",
  verifyTaskAccess("body", "task_id"),
  verifyNonGuestTaskAccess("body", "task_id", PROJECT_ROLE_PERMISSIONS.EDIT_TASKS),
  verifyTaskRolePermission("body", "task_id", PROJECT_ROLE_PERMISSIONS.EDIT_TASKS),
  safeControllerFunction(TaskChecklistsController.createChecklist)
);

taskChecklistsApiRouter.put(
  "/reorder",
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

taskChecklistsApiRouter.get(
  "/:taskId",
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
