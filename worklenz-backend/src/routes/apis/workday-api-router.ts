import express from "express";

import WorkdayController from "../../controllers/workday-controller";
import verifyNonGuestWorkdayAccess from "../../middlewares/verify-non-guest-workday-access";
import safeControllerFunction from "../../shared/safe-controller-function";

const workdayApiRouter = express.Router();

workdayApiRouter.use(verifyNonGuestWorkdayAccess);

workdayApiRouter.get("/current", safeControllerFunction(WorkdayController.getCurrent));
workdayApiRouter.post("/start", safeControllerFunction(WorkdayController.start));
workdayApiRouter.post("/stop", safeControllerFunction(WorkdayController.stop));
workdayApiRouter.get("/attendance", safeControllerFunction(WorkdayController.getAttendance));
workdayApiRouter.get("/attendance/:userId", safeControllerFunction(WorkdayController.getEmployeeAttendance));

export default workdayApiRouter;
