import createHttpError from "http-errors";
import { Request, Response } from "express";
import { ServerResponse } from "../models/server-response";
import { parseProvisioningRequest } from "../services/provisioning/provisioning-request";
import { ProvisioningWorkspaceService } from "../services/provisioning/provisioning-workspace.service";

export default class ProvisioningController {
  /** POST /api/v1/admin/provisioning/workspaces. Authenticated by the master key, not by a session. */
  public static async createWorkspace(req: Request, res: Response): Promise<Response> {
    let request;
    try {
      request = parseProvisioningRequest(req.body);
    } catch (error) {
      if (createHttpError.isHttpError(error)) {
        return res.status(error.statusCode).send(new ServerResponse(false, null, error.message));
      }
      throw error;
    }

    const result = await ProvisioningWorkspaceService.createWorkspace(request);
    return res.status(result.created ? 201 : 200).send(new ServerResponse(true, result));
  }
}
