import dns from "dns";
import axios from "axios";
import db from "../config/db";
import { EncryptionService } from "../services/encryption.service";
import { WebhookService } from "../services/webhooks/webhook.service";
import { deliverWebhookRequest } from "../services/webhooks/webhook-delivery-worker";
import { verifyWebhookSignature } from "../services/webhooks/webhook-signature";
import { WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";

/**
 * SSRF regression table (TAS-53): subscription create/update must reject every private,
 * loopback, link-local or malformed target, delivery must refuse a stored URL that has
 * become private, and redirects must never be followed.
 */

const TEAM_ID = "22222222-2222-4222-8222-222222222222";
const WEBHOOK_ID = "55555555-5555-4555-8555-555555555555";

const UNSAFE_URLS = [
  "http://127.0.0.1",
  "http://localhost",
  "http://[::1]",
  "http://169.254.169.254",
  "http://10.0.0.1",
  "http://192.168.1.1",
  "http://[::ffff:7f00:1]",
  "http://0.0.0.0",
  "file:///etc/passwd",
  "https://user:secret@hooks.example.com/hook",
];

/** Hostnames that look public but resolve to a private address. */
const REBINDING_HOSTS: Array<[string, string]> = [
  ["https://internal-a.example.com/hook", "10.1.2.3"],
  ["https://internal-b.example.com/hook", "127.0.0.1"],
  ["https://internal-c.example.com/hook", "192.168.0.7"],
  ["https://internal-d.example.com/hook", "169.254.169.254"],
  ["https://internal-e.example.com/hook", "::1"],
];

describe("Webhook SSRF regression table", () => {
  let querySpy: jest.SpyInstance;

  beforeEach(() => {
    delete process.env.WEBHOOK_ALLOW_LOCAL_URLS;
    process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    querySpy = jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("creation", () => {
    it.each(UNSAFE_URLS)("rejects %s", async (url) => {
      await expect(
        WebhookService.createWebhook({
          teamId: TEAM_ID,
          organizationId: "33333333-3333-4333-8333-333333333333",
          createdBy: "11111111-1111-4111-8111-111111111111",
          name: "Hook",
          url,
          events: [WEBHOOK_EVENTS.TASK_CREATED],
        } as never),
      ).rejects.toMatchObject({ status: 400 });
      expect(querySpy).not.toHaveBeenCalled();
    });

    it.each(REBINDING_HOSTS)("rejects %s resolving to %s", async (url, address) => {
      jest.spyOn(dns.promises, "lookup").mockResolvedValue([{ address, family: address.includes(":") ? 6 : 4 }] as never);
      await expect(
        WebhookService.createWebhook({
          teamId: TEAM_ID,
          organizationId: "33333333-3333-4333-8333-333333333333",
          createdBy: "11111111-1111-4111-8111-111111111111",
          name: "Hook",
          url,
          events: [WEBHOOK_EVENTS.TASK_CREATED],
        } as never),
      ).rejects.toMatchObject({ status: 400 });
      expect(querySpy).not.toHaveBeenCalled();
    });
  });

  describe("update", () => {
    it.each(UNSAFE_URLS)("rejects %s", async (url) => {
      await expect(
        WebhookService.updateWebhook({ teamId: TEAM_ID, webhookId: WEBHOOK_ID, url } as never),
      ).rejects.toMatchObject({ status: 400 });
      // The URL is checked before the stored row is read, so nothing was touched.
      expect(querySpy).not.toHaveBeenCalled();
    });

    it.each(REBINDING_HOSTS)("rejects %s resolving to %s", async (url, address) => {
      jest.spyOn(dns.promises, "lookup").mockResolvedValue([{ address, family: address.includes(":") ? 6 : 4 }] as never);
      await expect(
        WebhookService.updateWebhook({ teamId: TEAM_ID, webhookId: WEBHOOK_ID, url } as never),
      ).rejects.toMatchObject({ status: 400 });
      expect(querySpy).not.toHaveBeenCalled();
    });
  });

  describe("delivery (defence in depth)", () => {
    const secret = "delivery-secret";
    const payload = {
      event_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      event_type: WEBHOOK_EVENTS.TASK_CREATED,
      timestamp: "2026-12-14T10:00:00.000Z",
      team_id: TEAM_ID,
      project_id: null,
      actor: null,
      data: {},
      changes: null,
    };

    it.each(UNSAFE_URLS)("refuses a stored URL that is now %s", async (url) => {
      const postSpy = jest.spyOn(axios, "post");
      const result = await deliverWebhookRequest({
        deliveryId: "deliv-1",
        eventType: payload.event_type,
        payload,
        url,
        secretEncrypted: EncryptionService.encrypt(secret),
      });

      expect(postSpy).not.toHaveBeenCalled();
      expect(result.success).toBe(false);
      expect(result.responseStatus).toBeNull();
    });

    it("does not follow redirects and treats a 3xx as a failed attempt", async () => {
      const postSpy = jest.spyOn(axios, "post").mockResolvedValue({ status: 302, data: "", headers: { location: "http://169.254.169.254/" } } as never);
      const result = await deliverWebhookRequest({
        deliveryId: "deliv-2",
        eventType: payload.event_type,
        payload,
        url: "https://hooks.example.com/hook",
        secretEncrypted: EncryptionService.encrypt(secret),
      });

      expect(postSpy).toHaveBeenCalledTimes(1);
      const [, , config] = postSpy.mock.calls[0];
      expect(config?.maxRedirects).toBe(0);
      expect(result.success).toBe(false);
      expect(result.responseStatus).toBe(302);
    });
  });

  describe("signed delivery stays off the request path", () => {
    it("enqueueEvent only writes the outbox row and never calls the endpoint", async () => {
      const postSpy = jest.spyOn(axios, "post");
      querySpy.mockResolvedValue({ rows: [{ id: "delivery-1" }] } as never);

      const ids = await WebhookService.enqueueEvent({
        teamId: TEAM_ID,
        projectId: null,
        eventType: WEBHOOK_EVENTS.TASK_DEPENDENCY_CREATED,
        actor: { user_id: "u-1", team_member_id: null, name: null },
        data: { dependency_id: "dep-1", task_id: "t-1", related_task_id: "t-2", dependency_type: "blocked_by" },
      });

      expect(ids).toEqual(["delivery-1"]);
      expect(postSpy).not.toHaveBeenCalled();
    });

    it("the worker later sends the stored payload with a valid HMAC signature", async () => {
      const secret = "worker-secret";
      const payload = {
        event_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        event_type: WEBHOOK_EVENTS.TASK_DEPENDENCY_DELETED,
        timestamp: "2026-12-14T10:00:00.000Z",
        team_id: TEAM_ID,
        project_id: null,
        actor: { user_id: "u-1", team_member_id: null, name: null },
        data: { dependency_id: "dep-1" },
        changes: null,
      };
      const postSpy = jest.spyOn(axios, "post").mockResolvedValue({ status: 200, data: "ok" } as never);
      const result = await deliverWebhookRequest({
        deliveryId: "deliv-3",
        eventType: payload.event_type,
        payload,
        url: "https://hooks.example.com/hook",
        secretEncrypted: EncryptionService.encrypt(secret),
      });

      expect(result.success).toBe(true);
      const [, rawBody, config] = postSpy.mock.calls[0];
      const headers = config?.headers as Record<string, string>;
      expect(headers["X-Worklenz-Event"]).toBe(WEBHOOK_EVENTS.TASK_DEPENDENCY_DELETED);
      expect(verifyWebhookSignature(rawBody as string, headers["X-Worklenz-Signature-256"], secret)).toBe(true);
    });
  });
});
