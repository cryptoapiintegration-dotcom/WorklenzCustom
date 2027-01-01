import express from "express";

import TaskCommentsController from "../../controllers/task-comments-controller";

import idParamValidator from "../../middlewares/validators/id-param-validator";
import taskCommentBodyValidator from "../../middlewares/validators/task-comment-body-validator";
import taskCommentThreadFieldsValidator from "../../middlewares/validators/task-comment-thread-fields-validator";
import taskCommentReadValidator from "../../middlewares/validators/task-comment-read-validator";
import taskCommentAttachmentValidator from "../../middlewares/validators/task-comment-attachment-validator";
import safeControllerFunction from "../../shared/safe-controller-function";
import verifyTaskAccess, {commentExistsOr404, rejectGuestViaComment, verifyTaskAccessViaComment, verifyTaskAccessViaCommentAttachment, verifyNonGuestTaskAccess, verifyTaskRolePermission} from "../../middlewares/verify-task-access";
import { PROJECT_ROLE_PERMISSIONS } from "../../shared/organization-permissions";

import {useTaskOfComment, verifyCommentUpdateRefs, verifyNewCommentRefs} from "../../middlewares/verify-workspace-refs";

const taskCommentsApiRouter = express.Router();

taskCommentsApiRouter.post("/", taskCommentBodyValidator, taskCommentThreadFieldsValidator, verifyTaskAccess('body', 'task_id'), verifyTaskRolePermission('body', 'task_id', PROJECT_ROLE_PERMISSIONS.COMMENT), verifyNewCommentRefs, safeControllerFunction(TaskCommentsController.create));
// Thread actions. PATCH is used by no other route on this router, so these cannot be shadowed.
const threadActionGuards = [idParamValidator, commentExistsOr404('params', 'id'), verifyTaskAccessViaComment('params', 'id'), rejectGuestViaComment('params', 'id')];
taskCommentsApiRouter.patch("/:id/assign", ...threadActionGuards, safeControllerFunction(TaskCommentsController.assign));
taskCommentsApiRouter.patch("/:id/resolve", ...threadActionGuards, safeControllerFunction(TaskCommentsController.resolve));
taskCommentsApiRouter.patch("/:id/reopen", ...threadActionGuards, safeControllerFunction(TaskCommentsController.reopen));
taskCommentsApiRouter.get("/download", verifyTaskAccessViaCommentAttachment('query', 'id'), safeControllerFunction(TaskCommentsController.download));
taskCommentsApiRouter.get("/resolve/:id", idParamValidator, verifyTaskAccessViaComment('params', 'id'), safeControllerFunction(TaskCommentsController.resolveShortLink));
taskCommentsApiRouter.get("/:id", idParamValidator, verifyTaskAccess('params', 'id'), safeControllerFunction(TaskCommentsController.getByTaskId));
// Session only: the route is deliberately absent from the MCP allowlist.
taskCommentsApiRouter.post("/:id/read", idParamValidator, taskCommentReadValidator, verifyTaskAccess('params', 'id', {allowReadOnlyViewers: true}), safeControllerFunction(TaskCommentsController.markRead));
taskCommentsApiRouter.delete("/attachment/:id/:taskId", idParamValidator, verifyNonGuestTaskAccess('params', 'taskId', PROJECT_ROLE_PERMISSIONS.COMMENT), safeControllerFunction(TaskCommentsController.deleteAttachmentById));

taskCommentsApiRouter.delete("/:id/:taskId", idParamValidator, verifyTaskAccess('params', 'taskId'), verifyTaskRolePermission('params', 'taskId', PROJECT_ROLE_PERMISSIONS.COMMENT), safeControllerFunction(TaskCommentsController.deleteById));

taskCommentsApiRouter.put("/reaction/:id", verifyTaskAccessViaComment('params', 'id'), useTaskOfComment, safeControllerFunction(TaskCommentsController.updateReaction));
taskCommentsApiRouter.put("/:id", taskCommentBodyValidator, verifyTaskAccessViaComment('params', 'id'), verifyCommentUpdateRefs, safeControllerFunction(TaskCommentsController.update));
taskCommentsApiRouter.post("/attachment", taskCommentAttachmentValidator, verifyTaskAccess('body', 'task_id'), verifyTaskRolePermission('body', 'task_id', PROJECT_ROLE_PERMISSIONS.COMMENT), verifyNewCommentRefs, safeControllerFunction(TaskCommentsController.createAttachment));

export default taskCommentsApiRouter;
