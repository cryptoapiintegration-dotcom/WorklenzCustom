import teamOwnerOrAdminValidator from "../middlewares/validators/team-owner-or-admin-validator";
import WebhooksController from "../controllers/webhooks-controller";
import { WebhookService } from "../services/webhooks/webhook.service";
import { WEBHOOK_EVENT_LIST, WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { TEAM_ROLE_NAMES } from "../shared/team-permissions";

function createMockRes() {
  const res: Partial<IWorkLenzResponse> & { statusCode?: number; body?: unknown } = {};
  res.status = jest.fn((code: number) => {
    res.statusCode = code;
    return res as IWorkLenzResponse;
  });
  res.send = jest.fn((payload: unknown) => {
    res.body = payload;
    return res as IWorkLenzResponse;
  });
  return res as IWorkLenzResponse & { statusCode?: number; body?: any };
}

describe("Webhooks API permissions (owner || is_admin)", () => {
  it("allows Owner and Admin, rejects Member and Team Lead with 401", () => {
    const next = jest.fn();

    const ownerReq = { user: { id: "u1", owner: true, is_admin: false } } as unknown as IWorkLenzRequest;
    teamOwnerOrAdminValidator(ownerReq, createMockRes(), next);
    expect(next).toHaveBeenCalledTimes(1);

    const adminReq = {
      user: { id: "u2", owner: false, is_admin: true, role_name: TEAM_ROLE_NAMES.ADMIN },
    } as unknown as IWorkLenzRequest;
    teamOwnerOrAdminValidator(adminReq, createMockRes(), next);
    expect(next).toHaveBeenCalledTimes(2);

    const memberRes = createMockRes();
    const memberReq = {
      user: { id: "u3", owner: false, is_admin: false, role_name: TEAM_ROLE_NAMES.MEMBER },
    } as unknown as IWorkLenzRequest;
    teamOwnerOrAdminValidator(memberReq, memberRes, next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(memberRes.statusCode).toBe(401);

    const leadRes = createMockRes();
    const leadReq = {
      user: { id: "u4", owner: false, is_admin: false, role_name: TEAM_ROLE_NAMES.TEAM_LEAD },
    } as unknown as IWorkLenzRequest;
    teamOwnerOrAdminValidator(leadReq, leadRes, next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(leadRes.statusCode).toBe(401);
  });
});

describe("WebhooksController CRUD, ping and deliveries", () => {
  const baseUser = {
    id: "11111111-1111-4111-8111-111111111111",
    team_id: "22222222-2222-4222-8222-222222222222",
    organization_id: "33333333-3333-4333-8333-333333333333",
    team_member_id: "44444444-4444-4444-8444-444444444444",
    name: "Admin User",
    owner: false,
    is_admin: true,
  };

  it("lists available webhook events", async () => {
    const req = { user: baseUser } as unknown as IWorkLenzRequest;
    const res = createMockRes();
    await WebhooksController.listEvents(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.done).toBe(true);
    expect(res.body.body).toEqual(WEBHOOK_EVENT_LIST);
  });

  it("creates webhook and returns secret once (201)", async () => {
    const createdDto = {
      id: "55555555-5555-4555-8555-555555555555",
      team_id: baseUser.team_id,
      organization_id: baseUser.organization_id,
      project_id: null,
      name: "Emplair Connector",
      url: "https://hooks.example.com/worklenz",
      events: [WEBHOOK_EVENTS.TASK_CREATED],
      is_active: true,
      created_by: baseUser.id,
      created_at: "2026-12-14T10:00:00.000Z",
      updated_at: "2026-12-14T10:00:00.000Z",
      secret: "generated-secret",
    };
    const createSpy = jest.spyOn(WebhookService, "createWebhook").mockResolvedValue(createdDto);

    const req = {
      user: baseUser,
      body: {
        name: "Emplair Connector",
        url: "https://hooks.example.com/worklenz",
        events: [WEBHOOK_EVENTS.TASK_CREATED],
      },
    } as unknown as IWorkLenzRequest;
    const res = createMockRes();
    await WebhooksController.create(req, res);

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(res.statusCode).toBe(201);
    expect(res.body.done).toBe(true);
    expect(res.body.body.secret).toBe("generated-secret");
  });

  it("returns 400 on SSRF or invalid URL during create", async () => {
    const req = {
      user: baseUser,
      body: {
        name: "Bad Hook",
        url: "http://127.0.0.1/internal",
        events: [WEBHOOK_EVENTS.TASK_CREATED],
      },
    } as unknown as IWorkLenzRequest;
    const res = createMockRes();
    await WebhooksController.create(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.done).toBe(false);
  });

  it("returns 400 on non-string name/url/secret or non-boolean is_active in create and update", async () => {
    for (const badBody of [
      { name: 123, url: "https://hooks.example.com/ok", events: [WEBHOOK_EVENTS.TASK_CREATED] },
      { name: "Hook", url: { href: "https://hooks.example.com/ok" }, events: [WEBHOOK_EVENTS.TASK_CREATED] },
      { name: "Hook", url: "https://hooks.example.com/ok", events: [WEBHOOK_EVENTS.TASK_CREATED], secret: 12345 },
      { name: "Hook", url: "https://hooks.example.com/ok", events: [WEBHOOK_EVENTS.TASK_CREATED], is_active: "false" },
    ]) {
      const req = { user: baseUser, body: badBody } as unknown as IWorkLenzRequest;
      const res = createMockRes();
      await WebhooksController.create(req, res);
      expect(res.statusCode).toBe(400);
      expect(res.body.done).toBe(false);
    }

    for (const badUpdate of [
      { name: 123 },
      { url: ["https://hooks.example.com/ok"] },
      { is_active: "false" },
    ]) {
      const req = {
        user: baseUser,
        params: { id: "55555555-5555-4555-8555-555555555555" },
        body: badUpdate,
      } as unknown as IWorkLenzRequest;
      const res = createMockRes();
      await WebhooksController.update(req, res);
      expect(res.statusCode).toBe(400);
      expect(res.body.done).toBe(false);
    }
  });

  it("rotates secret and sends ping", async () => {
    jest.spyOn(WebhookService, "rotateSecret").mockResolvedValue({
      id: "55555555-5555-4555-8555-555555555555",
      secret: "new-secret",
    });
    const rotateReq = {
      user: baseUser,
      params: { id: "55555555-5555-4555-8555-555555555555" },
    } as unknown as IWorkLenzRequest;
    const rotateRes = createMockRes();
    await WebhooksController.rotateSecret(rotateReq, rotateRes);
    expect(rotateRes.statusCode).toBe(200);
    expect(rotateRes.body.body.secret).toBe("new-secret");

    jest.spyOn(WebhookService, "sendPing").mockResolvedValue({
      id: "66666666-6666-4666-8666-666666666666",
      webhook_id: "55555555-5555-4555-8555-555555555555",
      event_id: "77777777-7777-4777-8777-777777777777",
      event_type: WEBHOOK_EVENTS.WEBHOOK_PING,
      payload: {
        event_id: "77777777-7777-4777-8777-777777777777",
        event_type: WEBHOOK_EVENTS.WEBHOOK_PING,
        timestamp: "2026-12-14T10:00:00.000Z",
        team_id: baseUser.team_id,
        project_id: null,
        actor: null,
        data: { zen: "Worklenz webhook ping" },
        changes: null,
      },
      status: "delivered",
      attempts: 1,
      next_attempt_at: "2026-12-14T10:00:00.000Z",
      response_status: 200,
      response_body_excerpt: "ok",
      error_message: null,
      delivered_at: "2026-12-14T10:00:00.000Z",
      created_at: "2026-12-14T10:00:00.000Z",
      updated_at: "2026-12-14T10:00:00.000Z",
    });
    const pingRes = createMockRes();
    await WebhooksController.ping(rotateReq, pingRes);
    expect(pingRes.statusCode).toBe(200);
    expect(pingRes.body.body.status).toBe("delivered");
  });

  it("returns 404 when webhook does not exist for get/update/delete/deliveries", async () => {
    jest.spyOn(WebhookService, "getWebhookById").mockResolvedValue(null);
    jest.spyOn(WebhookService, "updateWebhook").mockResolvedValue(null);
    jest.spyOn(WebhookService, "deleteWebhook").mockResolvedValue(false);
    jest.spyOn(WebhookService, "listDeliveries").mockResolvedValue(null);

    const req = {
      user: baseUser,
      params: { id: "55555555-5555-4555-8555-555555555555" },
      query: {},
      body: { name: "Updated" },
    } as unknown as IWorkLenzRequest;

    const getRes = createMockRes();
    await WebhooksController.getById(req, getRes);
    expect(getRes.statusCode).toBe(404);

    const updRes = createMockRes();
    await WebhooksController.update(req, updRes);
    expect(updRes.statusCode).toBe(404);

    const delRes = createMockRes();
    await WebhooksController.remove(req, delRes);
    expect(delRes.statusCode).toBe(404);

    const listDelivRes = createMockRes();
    await WebhooksController.listDeliveries(req, listDelivRes);
    expect(listDelivRes.statusCode).toBe(404);
  });
});
