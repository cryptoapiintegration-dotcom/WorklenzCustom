import express from "express";

import TeamDefaultStatusesController from "../../controllers/team-default-statuses-controller";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import teamOwnerOrAdminValidator from "../../middlewares/validators/team-owner-or-admin-validator";
import safeControllerFunction from "../../shared/safe-controller-function";

const teamDefaultStatusesApiRouter = express.Router();

teamDefaultStatusesApiRouter.get(
  "/",
  teamOwnerOrAdminValidator,
  safeControllerFunction(TeamDefaultStatusesController.get)
);
teamDefaultStatusesApiRouter.post(
  "/",
  teamOwnerOrAdminValidator,
  safeControllerFunction(TeamDefaultStatusesController.create)
);
teamDefaultStatusesApiRouter.post(
  "/reset",
  teamOwnerOrAdminValidator,
  safeControllerFunction(TeamDefaultStatusesController.reset)
);
teamDefaultStatusesApiRouter.put(
  "/order",
  teamOwnerOrAdminValidator,
  safeControllerFunction(TeamDefaultStatusesController.updateOrder)
);
teamDefaultStatusesApiRouter.put(
  "/name/:id",
  teamOwnerOrAdminValidator,
  idParamValidator,
  safeControllerFunction(TeamDefaultStatusesController.updateName)
);
teamDefaultStatusesApiRouter.put(
  "/color/:id",
  teamOwnerOrAdminValidator,
  idParamValidator,
  safeControllerFunction(TeamDefaultStatusesController.updateColor)
);
teamDefaultStatusesApiRouter.put(
  "/category/:id",
  teamOwnerOrAdminValidator,
  idParamValidator,
  safeControllerFunction(TeamDefaultStatusesController.updateCategory)
);
teamDefaultStatusesApiRouter.delete(
  "/:id",
  teamOwnerOrAdminValidator,
  idParamValidator,
  safeControllerFunction(TeamDefaultStatusesController.deleteById)
);

export default teamDefaultStatusesApiRouter;
