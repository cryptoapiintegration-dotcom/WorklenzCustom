import createHttpError from "http-errors";
import HandleExceptions from "../decorators/handle-exceptions";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import { WEBHOOK_EVENT_LIST } from "../services/webhooks/webhook-events";
import { WebhookService } from "../services/webhooks/webhook.service";
import { ServiceTokenService } from "../services/webhooks/service-token.service";
import { isValidUuid, validatePagination } from "../shared/validation-helpers";
import WorklenzControllerBase from "./worklenz-controller-base";

function sendHttpErrorIfKnown(error: unknown, res: IWorkLenzResponse): IWorkLenzResponse | null {
  if (createHttpError.isHttpError(error)) {
    return res.status(error.statusCode).send(new ServerResponse(false, null, error.message));
  }
  return null;
}

export default class WebhooksController extends WorklenzControllerBase {
  @HandleExceptions()
  public static async listEvents(_req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    return res.status(200).send(new ServerResponse(true, WEBHOOK_EVENT_LIST));
  }

  @HandleExceptions()
  public static async list(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const projectIdParam = typeof req.query.project_id === "string" ? req.query.project_id.trim() : "";
    if (projectIdParam && !isValidUuid(projectIdParam)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid project_id format"));
    }

    const webhooks = await WebhookService.listWebhooks(teamId, projectIdParam || null);
    return res.status(200).send(new ServerResponse(true, webhooks));
  }

  @HandleExceptions()
  public static async getById(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const webhook = await WebhookService.getWebhookById(teamId, req.params.id);
    if (!webhook) {
      return res.status(404).send(new ServerResponse(false, null, "Webhook not found"));
    }

    return res.status(200).send(new ServerResponse(true, webhook));
  }

  @HandleExceptions()
  public static async create(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { user } = req;
    if (!user?.id || !user.team_id || !user.organization_id) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const projectId = req.body?.project_id ?? null;
    if (projectId !== null && (typeof projectId !== "string" || !isValidUuid(projectId))) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid project_id format"));
    }

    try {
      const created = await WebhookService.createWebhook({
        teamId: user.team_id,
        organizationId: user.organization_id,
        createdBy: user.id,
        name: req.body?.name,
        url: req.body?.url,
        events: req.body?.events,
        projectId,
        isActive: req.body?.is_active,
        secret: req.body?.secret,
      });

      return res.status(201).send(new ServerResponse(true, created, "Webhook created"));
    } catch (error) {
      const handled = sendHttpErrorIfKnown(error, res);
      if (handled) return handled;
      throw error;
    }
  }

  @HandleExceptions()
  public static async update(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const hasProjectId = Object.prototype.hasOwnProperty.call(req.body ?? {}, "project_id");
    const projectId = req.body?.project_id ?? null;
    if (hasProjectId && projectId !== null && (typeof projectId !== "string" || !isValidUuid(projectId))) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid project_id format"));
    }

    try {
      const updated = await WebhookService.updateWebhook({
        teamId,
        webhookId: req.params.id,
        name: req.body?.name,
        url: req.body?.url,
        events: req.body?.events,
        projectId: hasProjectId ? projectId : undefined,
        isActive: req.body?.is_active,
      });

      if (!updated) {
        return res.status(404).send(new ServerResponse(false, null, "Webhook not found"));
      }

      return res.status(200).send(new ServerResponse(true, updated, "Webhook updated"));
    } catch (error) {
      const handled = sendHttpErrorIfKnown(error, res);
      if (handled) return handled;
      throw error;
    }
  }

  @HandleExceptions()
  public static async remove(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const deleted = await WebhookService.deleteWebhook(teamId, req.params.id);
    if (!deleted) {
      return res.status(404).send(new ServerResponse(false, null, "Webhook not found"));
    }

    return res.status(200).send(new ServerResponse(true, { id: req.params.id }, "Webhook deleted"));
  }

  @HandleExceptions()
  public static async rotateSecret(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const rotated = await WebhookService.rotateSecret(teamId, req.params.id);
    if (!rotated) {
      return res.status(404).send(new ServerResponse(false, null, "Webhook not found"));
    }

    return res.status(200).send(new ServerResponse(true, rotated, "Webhook secret rotated"));
  }

  @HandleExceptions()
  public static async ping(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { user } = req;
    if (!user?.team_id) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const delivery = await WebhookService.sendPing(user.team_id, req.params.id, {
      user_id: user.id ?? null,
      team_member_id: user.team_member_id ?? null,
      name: user.name ?? null,
    });

    if (!delivery) {
      return res.status(404).send(new ServerResponse(false, null, "Webhook not found"));
    }

    return res.status(200).send(new ServerResponse(true, delivery));
  }

  @HandleExceptions()
  public static async listDeliveries(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const { pageSize, offset } = validatePagination(
      req.query.index as string | undefined,
      req.query.size as string | undefined,
      100,
    );

    const result = await WebhookService.listDeliveries(teamId, req.params.id, pageSize, offset);
    if (!result) {
      return res.status(404).send(new ServerResponse(false, null, "Webhook not found"));
    }

    return res.status(200).send(new ServerResponse(true, result));
  }

  @HandleExceptions()
  public static async listTokens(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const tokens = await ServiceTokenService.listTokens(teamId);
    return res.status(200).send(new ServerResponse(true, tokens));
  }

  @HandleExceptions()
  public static async createToken(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { user } = req;
    if (!user?.id || !user.team_id || !user.organization_id) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    try {
      const created = await ServiceTokenService.createToken({
        teamId: user.team_id,
        organizationId: user.organization_id,
        userId: user.id,
        name: req.body?.name,
        scopes: req.body?.scopes,
        expiresAt: req.body?.expires_at ?? null,
      });
      return res.status(201).send(new ServerResponse(true, created, "Service token created"));
    } catch (error) {
      const handled = sendHttpErrorIfKnown(error, res);
      if (handled) return handled;
      throw error;
    }
  }

  @HandleExceptions()
  public static async rotateToken(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const rotated = await ServiceTokenService.rotateToken(teamId, req.params.id);
    if (!rotated) {
      return res.status(404).send(new ServerResponse(false, null, "Service token not found"));
    }

    return res.status(200).send(new ServerResponse(true, rotated, "Service token rotated"));
  }

  @HandleExceptions()
  public static async revokeToken(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { user } = req;
    if (!user?.id || !user.team_id) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const revoked = await ServiceTokenService.revokeToken(user.team_id, req.params.id, user.id);
    if (!revoked) {
      return res.status(404).send(new ServerResponse(false, null, "Service token not found"));
    }

    return res.status(200).send(new ServerResponse(true, { id: req.params.id }, "Service token revoked"));
  }
}
