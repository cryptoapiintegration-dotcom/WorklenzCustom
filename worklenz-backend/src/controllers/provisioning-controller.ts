import createHttpError from "http-errors";
import { Request, Response } from "express";
import { ServerResponse } from "../models/server-response";
import { parseProvisioningRequest } from "../services/provisioning/provisioning-request";
import { ProvisioningTokenService } from "../services/provisioning/provisioning-token.service";
import { parseProvisioningTokenRequest, parseProvisioningUserRequest } from "../services/provisioning/provisioning-user-request";
import { ProvisioningUserService } from "../services/provisioning/provisioning-user.service";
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

  /**
   * POST /api/v1/admin/provisioning/users. Validation and service errors are HTTP errors that the provisioning
   * router turns into JSON responses.
   */
  public static async createUser(req: Request, res: Response): Promise<Response> {
    const result = await ProvisioningUserService.createUser(parseProvisioningUserRequest(req.body));
    return res.status(result.created ? 201 : 200).send(new ServerResponse(true, result));
  }

  /** POST /api/v1/admin/provisioning/tokens. The plaintext token appears only in the response that creates it. */
  public static async createToken(req: Request, res: Response): Promise<Response> {
    const result = await ProvisioningTokenService.createToken(parseProvisioningTokenRequest(req.body));
    return res.status(result.created ? 201 : 200).send(new ServerResponse(true, result));
  }
}
