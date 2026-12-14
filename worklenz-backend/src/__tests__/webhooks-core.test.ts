import dns from "dns";
import axios from "axios";
import db from "../config/db";
import { EncryptionService } from "../services/encryption.service";
import {
  signWebhookPayload,
  verifyWebhookSignature,
} from "../services/webhooks/webhook-signature";
import {
  validateWebhookUrl,
  validateWebhookUrlAsync,
} from "../services/webhooks/webhook-url-validator";
import {
  deliverWebhookRequest,
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_MAX_REQUEST_BODY_BYTES,
  WEBHOOK_MAX_RESPONSE_BYTES,
  WebhookDeliveryWorker,
} from "../services/webhooks/webhook-delivery-worker";
import {
  normalizeWebhookEvents,
  WebhookService,
} from "../services/webhooks/webhook.service";
import { WEBHOOK_EVENTS } from "../services/webhooks/webhook-events";

describe("Webhook HMAC-SHA256 signature", () => {
  const secret = "whsec_test_secret_123456";
  const body = JSON.stringify({ event_type: "task.created", data: { id: "t1" } });

  it("signs and verifies a payload", () => {
    const sig = signWebhookPayload(body, secret);
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(body, sig, secret)).toBe(true);
  });

  it("rejects tampered body, wrong secret, and malformed headers", () => {
    const sig = signWebhookPayload(body, secret);
    expect(verifyWebhookSignature("{}", sig, secret)).toBe(false);
    expect(verifyWebhookSignature(body, sig, "wrong-secret")).toBe(false);
    expect(verifyWebhookSignature(body, undefined, secret)).toBe(false);
    expect(verifyWebhookSignature(body, "sha1=abc", secret)).toBe(false);
    expect(verifyWebhookSignature(body, "sha256=nothex", secret)).toBe(false);
    expect(verifyWebhookSignature(body, sig, undefined)).toBe(false);
  });
});

describe("Webhook URL SSRF validation", () => {
  const originalEnv = process.env.WEBHOOK_ALLOW_LOCAL_URLS;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.WEBHOOK_ALLOW_LOCAL_URLS;
    } else {
      process.env.WEBHOOK_ALLOW_LOCAL_URLS = originalEnv;
    }
  });

  it("allows public https and http URLs with SSRF agents", () => {
    const res = validateWebhookUrl("https://hooks.example.com/worklenz", false);
    expect(res.normalizedUrl).toBe("https://hooks.example.com/worklenz");
    expect(res.httpAgent).toBeDefined();
    expect(res.httpsAgent).toBeDefined();
  });

  it.each([
    "",
    "not-a-url",
    "ftp://example.com/hook",
    "file:///etc/passwd",
    "https://user:pass@example.com/hook",
    "http://localhost:3000/hook",
    "http://localhost./hook",
    "http://sub.localhost/hook",
    "http://service.local/hook",
    "http://metadata.internal/hook",
    "http://127.0.0.1/hook",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.5/hook",
    "http://172.16.0.1/hook",
    "http://192.168.1.10/hook",
    "http://[::1]/hook",
    "http://[::ffff:7f00:1]/hook",
    "http://[::ffff:8.8.8.8]/hook",
    "http://[64:ff9b:1::1]/hook",
    "http://[fe80::1]/hook",
  ])("blocks unsafe or invalid URL: %s", (url) => {
    expect(() => validateWebhookUrl(url, false)).toThrow();
  });

  it("allows local URLs when WEBHOOK_ALLOW_LOCAL_URLS=true", () => {
    process.env.WEBHOOK_ALLOW_LOCAL_URLS = "true";
    const res = validateWebhookUrl("http://127.0.0.1:4000/webhook");
    expect(res.normalizedUrl).toBe("http://127.0.0.1:4000/webhook");
    expect(res.httpAgent).toBeUndefined();
    expect(res.httpsAgent).toBeUndefined();
  });

  it("still rejects non-http protocols and credentials even when local URLs are allowed", () => {
    process.env.WEBHOOK_ALLOW_LOCAL_URLS = "true";
    expect(() => validateWebhookUrl("ftp://127.0.0.1/hook")).toThrow();
    expect(() => validateWebhookUrl("http://user:pass@127.0.0.1/hook")).toThrow();
  });

  it.each([123, {}, [], true])("rejects non-string URL input with 400: %p", (badUrl) => {
    expect(() => validateWebhookUrl(badUrl)).toThrow(/must be a string/i);
  });

  it("blocks hostnames that resolve via DNS to private IPs in validateWebhookUrlAsync", async () => {
    const lookupSpy = jest.spyOn(dns.promises, "lookup").mockResolvedValue([
      { address: "127.0.0.1", family: 4 },
    ] as never);
    await expect(validateWebhookUrlAsync("https://rebind.example.com/hook", false)).rejects.toThrow(/disallowed/i);
    lookupSpy.mockRestore();
  });

  it("rejects unresolvable hostnames in validateWebhookUrlAsync", async () => {
    const lookupSpy = jest.spyOn(dns.promises, "lookup").mockRejectedValue(new Error("ENOTFOUND"));
    await expect(validateWebhookUrlAsync("https://nonexistent.invalid/hook", false)).rejects.toThrow(/resolve/i);
    lookupSpy.mockRestore();
  });
});

describe("Webhook events normalization & enqueueEvent", () => {
  it("normalizes and deduplicates valid events", () => {
    expect(normalizeWebhookEvents([" task.created ", "task.created", "project.updated"])).toEqual([
      "task.created",
      "project.updated",
    ]);
  });

  it("rejects empty, non-string, or unknown events", () => {
    expect(() => normalizeWebhookEvents([])).toThrow();
    expect(() => normalizeWebhookEvents(["task.nonexistent"])).toThrow();
    expect(() => normalizeWebhookEvents([123, "task.created"])).toThrow(/must be strings/i);
  });

  it("builds standardized RFC 3339 UTC payload and enqueues deliveries", async () => {
    const querySpy = jest.spyOn(db, "query").mockResolvedValue({
      rows: [{ id: "11111111-1111-4111-8111-111111111111" }],
    } as never);

    const ids = await WebhookService.enqueueEvent({
      teamId: "22222222-2222-4222-8222-222222222222",
      projectId: "33333333-3333-4333-8333-333333333333",
      eventType: WEBHOOK_EVENTS.TASK_CREATED,
      actor: {
        user_id: "44444444-4444-4444-8444-444444444444",
        team_member_id: "55555555-5555-4555-8555-555555555555",
        name: "Alice",
      },
      data: { id: "task-1", name: "Test task" },
      changes: { status: { old: "To Do", new: "In Progress" } },
    });

    expect(ids).toEqual(["11111111-1111-4111-8111-111111111111"]);
    expect(querySpy).toHaveBeenCalledTimes(1);
    const [, params] = querySpy.mock.calls[0];
    expect(params?.[1]).toBe(WEBHOOK_EVENTS.TASK_CREATED);
    const payload = JSON.parse(String(params?.[2]));
    expect(payload).toMatchObject({
      event_type: WEBHOOK_EVENTS.TASK_CREATED,
      team_id: "22222222-2222-4222-8222-222222222222",
      project_id: "33333333-3333-4333-8333-333333333333",
      actor: {
        user_id: "44444444-4444-4444-8444-444444444444",
        team_member_id: "55555555-5555-4555-8555-555555555555",
        name: "Alice",
      },
      data: { id: "task-1", name: "Test task" },
      changes: { status: { old: "To Do", new: "In Progress" } },
    });
    expect(payload.event_id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(payload.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("strips NUL bytes from payload strings before JSON.stringify in enqueueEvent", async () => {
    const querySpy = jest.spyOn(db, "query").mockResolvedValue({
      rows: [{ id: "11111111-1111-4111-8111-111111111111" }],
    } as never);

    const createdAt = new Date("2026-12-14T10:15:30.000Z");
    await WebhookService.enqueueEvent({
      teamId: "22222222-2222-4222-8222-222222222222",
      eventType: WEBHOOK_EVENTS.TASK_UPDATED,
      actor: { user_id: "u1", team_member_id: "tm1", name: "Al\0ice" },
      data: { name: "Task\0Name", nested: ["a\0b"], created_at: createdAt },
      changes: {
        name: { old: "Old\0", new: "New\0" },
        end_date: { old: null, new: createdAt },
      },
    });

    const serialized = String(querySpy.mock.calls[0]?.[1]?.[2]);
    expect(serialized).not.toContain("\\u0000");
    const parsed = JSON.parse(serialized);
    expect(parsed.actor.name).toBe("Alice");
    expect(parsed.data).toEqual({
      name: "TaskName",
      nested: ["ab"],
      created_at: "2026-12-14T10:15:30.000Z",
    });
    expect(parsed.changes).toEqual({
      name: { old: "Old", new: "New" },
      end_date: { old: null, new: "2026-12-14T10:15:30.000Z" },
    });
  });
});

describe("WebhookDeliveryWorker & deliverWebhookRequest", () => {
  const originalKey = process.env.ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  });

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.ENCRYPTION_KEY;
    } else {
      process.env.ENCRYPTION_KEY = originalKey;
    }
  });

  it("delivers signed payload with required headers and marks delivered on 2xx", async () => {
    const secret = "my-webhook-secret";
    const encrypted = EncryptionService.encrypt(secret);
    const payload = {
      event_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      event_type: WEBHOOK_EVENTS.TASK_CREATED,
      timestamp: "2026-12-14T10:00:00.000Z",
      team_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      project_id: null,
      actor: null,
      data: { ok: true },
      changes: null,
    };

    const postSpy = jest.spyOn(axios, "post").mockResolvedValue({
      status: 200,
      data: "ok",
    } as never);
    const querySpy = jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as never);

    const worker = new WebhookDeliveryWorker();
    await worker.processDelivery({
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      webhook_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      event_id: payload.event_id,
      event_type: payload.event_type,
      payload,
      attempts: 1,
      url: "https://hooks.example.com/endpoint",
      secret_encrypted: encrypted,
      is_active: true,
    });

    expect(postSpy).toHaveBeenCalledTimes(1);
    const [url, rawBody, config] = postSpy.mock.calls[0];
    expect(url).toBe("https://hooks.example.com/endpoint");
    expect(config?.maxRedirects).toBe(0);
    const headers = config?.headers as Record<string, string>;
    expect(headers["X-Worklenz-Event"]).toBe(WEBHOOK_EVENTS.TASK_CREATED);
    expect(headers["X-Worklenz-Delivery-Id"]).toBe("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect(headers["X-Worklenz-Timestamp"]).toBe("2026-12-14T10:00:00.000Z");
    expect(verifyWebhookSignature(rawBody as string, headers["X-Worklenz-Signature-256"], secret)).toBe(true);

    expect(querySpy).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'delivered'"),
      ["cccccccc-cccc-4ccc-8ccc-cccccccccccc", 200, "ok"],
    );
  });

  it("retries with exponential backoff on 5xx and marks failed at max attempts", async () => {
    const encrypted = EncryptionService.encrypt("secret");
    const payload = {
      event_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      event_type: WEBHOOK_EVENTS.TASK_UPDATED,
      timestamp: "2026-12-14T10:00:00.000Z",
      team_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      project_id: null,
      actor: null,
      data: {},
      changes: null,
    };

    jest.spyOn(axios, "post").mockResolvedValue({
      status: 503,
      data: "service unavailable",
    } as never);
    const querySpy = jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as never);

    const worker = new WebhookDeliveryWorker();
    await worker.processDelivery({
      id: "deliv-1",
      webhook_id: "wh-1",
      event_id: payload.event_id,
      event_type: payload.event_type,
      payload,
      attempts: 2,
      url: "https://hooks.example.com/endpoint",
      secret_encrypted: encrypted,
      is_active: true,
    });

    expect(querySpy).toHaveBeenLastCalledWith(
      expect.stringContaining("SET status = $2"),
      ["deliv-1", "pending", 503, "service unavailable", "Webhook endpoint responded with HTTP 503", "60"],
    );

    await worker.processDelivery({
      id: "deliv-1",
      webhook_id: "wh-1",
      event_id: payload.event_id,
      event_type: payload.event_type,
      payload,
      attempts: WEBHOOK_MAX_ATTEMPTS,
      url: "https://hooks.example.com/endpoint",
      secret_encrypted: encrypted,
      is_active: true,
    });

    expect(querySpy).toHaveBeenLastCalledWith(
      expect.stringContaining("SET status = $2"),
      ["deliv-1", "failed", 503, "service unavailable", "Webhook endpoint responded with HTTP 503", String(30 * 2 ** (WEBHOOK_MAX_ATTEMPTS - 1))],
    );
  });

  it("blocks SSRF target at delivery time without calling axios", async () => {
    const encrypted = EncryptionService.encrypt("secret");
    const postSpy = jest.spyOn(axios, "post");
    const res = await deliverWebhookRequest({
      deliveryId: "deliv-ssrf",
      eventType: WEBHOOK_EVENTS.WEBHOOK_PING,
      payload: {
        event_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        event_type: WEBHOOK_EVENTS.WEBHOOK_PING,
        timestamp: "2026-12-14T10:00:00.000Z",
        team_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        project_id: null,
        actor: null,
        data: {},
        changes: null,
      },
      url: "http://169.254.169.254/latest/meta-data",
      secretEncrypted: encrypted,
    });

    expect(postSpy).not.toHaveBeenCalled();
    expect(res.success).toBe(false);
    expect(res.errorMessage).toMatch(/not allowed/i);
  });

  it("configures proxy=false, responseType=text, maxContentLength and strips NUL bytes", async () => {
    const encrypted = EncryptionService.encrypt("secret");
    const postSpy = jest.spyOn(axios, "post").mockResolvedValue({
      status: 200,
      data: "ok\0with\0nul",
    } as never);

    const res = await deliverWebhookRequest({
      deliveryId: "deliv-nul",
      eventType: WEBHOOK_EVENTS.TASK_CREATED,
      payload: {
        event_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        event_type: WEBHOOK_EVENTS.TASK_CREATED,
        timestamp: "2026-12-14T10:00:00.000Z",
        team_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        project_id: null,
        actor: null,
        data: {},
        changes: null,
      },
      url: "https://hooks.example.com/endpoint",
      secretEncrypted: encrypted,
    });

    const config = postSpy.mock.calls[0]?.[2];
    expect(config?.proxy).toBe(false);
    expect(config?.responseType).toBe("text");
    expect(config?.maxContentLength).toBe(WEBHOOK_MAX_RESPONSE_BYTES);
    expect(config?.signal).toBeDefined();
    expect(res.responseBodyExcerpt).toBe("okwithnul");
  });

  it("allows outgoing webhook payload > 64 KB using WEBHOOK_MAX_REQUEST_BODY_BYTES while keeping maxContentLength at 64 KB", async () => {
    const encrypted = EncryptionService.encrypt("secret");
    const postSpy = jest.spyOn(axios, "post").mockResolvedValue({
      status: 200,
      data: "ok",
    } as never);

    const res = await deliverWebhookRequest({
      deliveryId: "deliv-large",
      eventType: WEBHOOK_EVENTS.TASK_UPDATED,
      payload: {
        event_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        event_type: WEBHOOK_EVENTS.TASK_UPDATED,
        timestamp: "2026-12-14T10:00:00.000Z",
        team_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        project_id: null,
        actor: null,
        data: { description: "x".repeat(100 * 1024) },
        changes: null,
      },
      url: "https://hooks.example.com/endpoint",
      secretEncrypted: encrypted,
    });

    expect(res.success).toBe(true);
    const [, rawBody, config] = postSpy.mock.calls[0] ?? [];
    expect(Buffer.byteLength(String(rawBody), "utf8")).toBeGreaterThan(WEBHOOK_MAX_RESPONSE_BYTES);
    expect(config?.maxBodyLength).toBe(WEBHOOK_MAX_REQUEST_BODY_BYTES);
    expect(config?.maxBodyLength).toBeGreaterThan(WEBHOOK_MAX_RESPONSE_BYTES);
    expect(config?.maxContentLength).toBe(WEBHOOK_MAX_RESPONSE_BYTES);
  });

  it("isolates per-item errors in tick() and marks max-attempts/ping stale deliveries failed", async () => {
    const worker = new WebhookDeliveryWorker();
    const querySpy = jest.spyOn(db, "query").mockResolvedValue({ rows: [] } as never);
    await worker.recoverStale();
    expect(querySpy).toHaveBeenCalledWith(
      expect.stringContaining("WHEN attempts >= $2 OR event_type = $3 THEN 'failed'"),
      [10, WEBHOOK_MAX_ATTEMPTS, WEBHOOK_EVENTS.WEBHOOK_PING],
    );

    const claimSpy = jest.spyOn(worker, "claim")
      .mockResolvedValueOnce({
        id: "d1",
        webhook_id: "w1",
        event_id: "e1",
        event_type: WEBHOOK_EVENTS.TASK_CREATED,
        payload: {} as never,
        attempts: 1,
        url: "https://hooks.example.com/1",
        secret_encrypted: "enc",
        is_active: true,
      })
      .mockResolvedValueOnce({
        id: "d2",
        webhook_id: "w1",
        event_id: "e2",
        event_type: WEBHOOK_EVENTS.TASK_CREATED,
        payload: {} as never,
        attempts: 1,
        url: "https://hooks.example.com/2",
        secret_encrypted: "enc",
        is_active: true,
      })
      .mockResolvedValueOnce(null);

    const processSpy = jest.spyOn(worker, "processDelivery")
      .mockRejectedValueOnce(new Error("boom\0"))
      .mockResolvedValueOnce(undefined);

    await worker.tick();
    expect(claimSpy).toHaveBeenCalledTimes(3);
    expect(processSpy).toHaveBeenCalledTimes(2);
    expect(querySpy).toHaveBeenCalledWith(
      expect.stringContaining("SET status = $2"),
      ["d1", "pending", "boom", "30"],
    );
  });

  it("validates EncryptionService placeholder/hex and webhook secret length", async () => {
    process.env.ENCRYPTION_KEY = "CHANGE_THIS_TO_64_CHAR_HEX_STRING";
    expect(() => EncryptionService.encrypt("hello")).toThrow(/Encryption failed/);

    process.env.ENCRYPTION_KEY = "z".repeat(64);
    expect(() => EncryptionService.encrypt("hello")).toThrow(/Encryption failed/);

    process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const lookupSpy = jest.spyOn(dns.promises, "lookup").mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ] as never);

    await expect(
      WebhookService.createWebhook({
        teamId: "22222222-2222-4222-8222-222222222222",
        organizationId: "33333333-3333-4333-8333-333333333333",
        createdBy: "44444444-4444-4444-8444-444444444444",
        name: "Hook",
        url: "https://hooks.example.com/ok",
        events: [WEBHOOK_EVENTS.TASK_CREATED],
        secret: "short",
      }),
    ).rejects.toThrow(/between 16 and 256/i);
    lookupSpy.mockRestore();
  });
});
