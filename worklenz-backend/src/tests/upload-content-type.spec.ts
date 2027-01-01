/**
 * The stored content type on every upload path outside the comment endpoints: real validators,
 * handlers and storage layer, with local storage on a real directory, and S3 and Azure behind mocked clients.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { createMockRequest, createMockResponse } from "./utils/express-mock";

jest.mock("axios");
jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), connect: jest.fn(), pool: { connect: jest.fn(), query: jest.fn() } },
}));
jest.mock("../shared/entitlements/gates", () => ({
  __esModule: true,
  teamCanUseFeature: jest.fn(async () => true),
  isEnforceMode: jest.fn(() => false),
}));
jest.mock("../shared/io", () => ({ __esModule: true, IO: { getInstance: jest.fn(() => null) } }));
jest.mock("../services/webhooks/domain-event-emitter", () => ({
  __esModule: true,
  DomainEventEmitter: { resolveTeamIdByProject: jest.fn(), buildActorFromRequest: jest.fn(), emit: jest.fn() },
}));

const OPAQUE = "binary/octet-stream";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4//8/AAX+Av5Y8msOAAAAAElFTkSuQmCC",
  "base64"
);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const HTML = Buffer.from("<!doctype html><script>alert(document.domain)</script>");
const XML = Buffer.from('<?xml version="1.0"?><catalog><item id="1">Kept as is</item></catalog>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect/></svg>');

const dataUrl = (content: Buffer, mime: string) => `data:${mime};base64,${content.toString("base64")}`;

describe.each(["local", "s3"])("stored content type on %s storage", provider => {
  const originalEnv = process.env;
  let storageRoot: string;
  let modules: Record<string, any>;
  let s3Send: jest.SpyInstance;
  let dbClient: { query: jest.Mock; release: jest.Mock };
  /** What the mocked bucket holds before a confirm request. */
  let uploaded: Buffer;

  const storageDir = () => path.join(storageRoot, "storage");

  const filesOnDisk = (dir = storageDir()): string[] =>
    !fs.existsSync(dir)
      ? []
      : fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
          const full = path.join(dir, entry.name);
          return entry.isDirectory() ? filesOnDisk(full) : [full];
        });

  const commands = (name: string) =>
    s3Send.mock.calls.map(([command]) => command).filter(command => command.constructor.name === name);

  /** The one stored file: its bytes and, on S3, the type it will be served with. */
  const expectStored = (type: string, content: Buffer) => {
    if (provider === "local") {
      const files = filesOnDisk();
      expect(files).toHaveLength(1);
      expect(fs.readFileSync(files[0])).toEqual(content);
      return;
    }
    const puts = commands("PutObjectCommand");
    expect(puts).toHaveLength(1);
    expect(puts[0].input.ContentType).toBe(type);
    expect(puts[0].input.Body).toEqual(content);
  };

  const expectNothingStored = () => {
    expect(s3Send).not.toHaveBeenCalled();
    expect(filesOnDisk()).toEqual([]);
  };

  const request = (options: Record<string, any> = {}) => {
    const { body, params, ...extra } = options;
    return Object.assign(
      createMockRequest({
        user: { id: "user-1", team_id: "team-1", owner_id: "user-1", name: "User" },
        body,
        params,
      }),
      extra
    );
  };

  const handle = async (handler: (req: any, res: any) => unknown, options: Record<string, any>) => {
    const res = createMockResponse();
    await handler(request(options), res);
    return res;
  };

  const validated = (
    validator: (req: any, res: any, next: () => void) => unknown,
    handler: (req: any, res: any) => unknown
  ) => async (req: any, res: any) => {
    let passed = false;
    await validator(req, res, () => { passed = true; });
    if (passed) await handler(req, res);
  };

  /** Answers the queries of every handler under test with one plausible row. */
  const defaultQuery = async (sql: string, params: any[] = []) => {
    const text = String(sql);
    if (text.includes("service_key = $")) return { rows: [], rowCount: 0 };
    if (text.includes("is_task_creation_restricted")) return { rows: [{ restricted: false }] };
    if (text.includes("create_task($1)")) return { rows: [{ task: { id: "task-1" } }] };
    if (text.includes("INSERT INTO task_attachments")) {
      const name = String(params[0]);
      return { rows: [{ id: "attachment-1", name, size: 1, type: name.split(".").pop()!.toLowerCase() }] };
    }
    return {
      rows: [{
        id: "row-1",
        amount: "100.00",
        status: "sent",
        payment_status: "unpaid",
        client_id: "client-1",
        team_id: "team-1",
        service_data: {},
        created_at: new Date().toISOString(),
      }],
      rowCount: 1,
    };
  };

  const createTaskAttachment = (file_name: string, content: Buffer, mime = "text/html") =>
    handle(
      validated(modules.taskAttachmentsValidator, modules.AttachmentController.createTaskAttachment),
      {
        body: {
          file: dataUrl(content, mime),
          file_name,
          task_id: "task-1",
          project_id: "project-1",
          size: content.length,
        },
      }
    );

  beforeAll(() => {
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "upload-type-"));
    // The storage modules read their settings when they are first imported.
    process.env = {
      ...originalEnv,
      STORAGE_PROVIDER: provider,
      STORAGE_LOCAL_URL: "",
      S3_PUBLIC_URL: "http://s3.test/bucket",
      S3_ENDPOINT: "http://s3.test",
      S3_REGION: "us-east-1",
      S3_BUCKET: "bucket",
      S3_ACCESS_KEY_ID: "test",
      S3_SECRET_ACCESS_KEY: "test",
    };
    const cwd = jest.spyOn(process, "cwd").mockReturnValue(storageRoot);
    jest.isolateModules(() => {
      const load = (file: string) => require(file).default;
      modules = {
        db: load("../config/db"),
        s3Client: require("../shared/s3-client").s3Client,
        storage: require("../shared/storage"),
        imageToWebp: load("../middlewares/image-to-webp"),
        taskAttachmentsValidator: load("../middlewares/validators/task-attachments-validator"),
        taskCreateBodyValidator: load("../middlewares/validators/task-create-body--validator"),
        projectFilesValidator: load("../middlewares/validators/project-files-validator"),
        AttachmentController: load("../controllers/attachment-controller"),
        TasksController: load("../controllers/tasks-controller"),
        ProjectCommentsController: load("../controllers/project-comments-controller"),
        ProjectFilesController: load("../controllers/project-files-controller"),
        ClientPortalAttachmentController: load("../controllers/client-portal-attachment-controller"),
        ClientsController: load("../controllers/clients-controller"),
        ServicesController: load("../controllers/client-portal/client-portal-services-controller"),
        InvoicesController: load("../controllers/client-portal/client-portal-invoices-controller"),
        SettingsController: load("../controllers/client-portal/client-portal-settings-controller"),
        OrganizationController: load("../controllers/admin-center/admin-center-organization-controller"),
        importTaskAttachments: require("../services/imports/commit-helpers").importTaskAttachments,
        portalFiles: require("../services/client-portal-v2/files.service"),
        axios: require("axios").default,
      };
    });
    cwd.mockRestore();
  });

  afterAll(() => {
    process.env = originalEnv;
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    fs.rmSync(storageDir(), { recursive: true, force: true });
    jest.spyOn(process, "cwd").mockReturnValue(storageRoot);
    uploaded = PNG;
    s3Send = jest.spyOn(modules.s3Client, "send").mockImplementation((async (command: any) => {
      if (command.constructor.name === "HeadObjectCommand") return { ContentLength: uploaded.length };
      if (command.constructor.name === "GetObjectCommand")
        return { Body: { transformToByteArray: async () => uploaded } };
      return {};
    }) as any);
    dbClient = { query: jest.fn(defaultQuery), release: jest.fn() };
    modules.db.query.mockImplementation(defaultQuery);
    modules.db.connect.mockImplementation(async () => dbClient);
    modules.db.pool.connect.mockImplementation(async () => dbClient);
    modules.db.pool.query.mockImplementation(defaultQuery);
  });

  describe("POST /attachments/tasks", () => {
    it.each([
      ["photo.png", PNG, "image/png"],
      ["photo.jpg", JPEG, "image/jpeg"],
      ["photo.png", HTML, OPAQUE],
      ["report.pdf", Buffer.from("%PDF-1.7"), "application/pdf"],
      ["page.html", HTML, OPAQUE],
      ["feed.xml", XML, OPAQUE],
      ["bundle.zip", Buffer.from("PK\u0003\u0004"), OPAQUE],
    ])("stores %s sent as text/html (case %#) with the type of its checked name", async (name, content, type) => {
      const res = await createTaskAttachment(name, content);

      expect(res.body.done).toBe(true);
      expectStored(type, content);
    });

    it("sanitizes SVG", async () => {
      const res = await createTaskAttachment("icon.svg", SVG);

      expect(res.body.done).toBe(true);
      const sanitized = provider === "local"
        ? fs.readFileSync(filesOnDisk()[0])
        : commands("PutObjectCommand")[0].input.Body;
      expect(sanitized.toString()).toContain("<rect");
      expect(sanitized.toString()).not.toContain("script");
      if (provider === "s3") expect(commands("PutObjectCommand")[0].input.ContentType).toBe("image/svg+xml");
    });

    it("rejects a file name with a path separator", async () => {
      const res = await createTaskAttachment("x.js/", Buffer.from("alert(1)"), "text/javascript");

      expect(res.body).toMatchObject({ done: false, message: "Attachment file name is not allowed." });
      expectNothingStored();
    });
  });

  describe("POST /tasks with attachments_raw", () => {
    const createTask = (...files: Array<[string, Buffer]>) =>
      handle(validated(modules.taskCreateBodyValidator, modules.TasksController.create), {
        body: {
          name: "Task",
          project_id: "project-1",
          attachments_raw: files.map(([file_name, content]) => ({
            file: dataUrl(content, "image/png"),
            file_name,
            project_id: "project-1",
            size: content.length,
          })),
        },
      });

    it("ignores the claimed type", async () => {
      const res = await createTask(["page.html", HTML]);

      expect(res.body.done).toBe(true);
      expectStored(OPAQUE, HTML);
    });

    it.each(["run.sh", "x.js/", ""])("creates nothing when one file is named %j", async name => {
      const res = await createTask(["photo.png", PNG], [name, HTML]);

      expect(res.body.done).toBe(false);
      expect(modules.db.query).not.toHaveBeenCalled();
      expectNothingStored();
    });
  });

  const claimed = { fileData: dataUrl(HTML, "image/png"), fileName: "page.html", fileType: "image/png" };

  it.each([
    ["project comment attachment", () =>
      handle(modules.ProjectCommentsController.uploadAttachment, {
        body: { ...claimed, project_id: "project-1" },
      })],
    ["client portal upload", () =>
      handle(modules.ClientPortalAttachmentController.uploadFile, {
        body: claimed, clientId: "client-1", organizationId: "org-1",
      })],
    ["ticket attachment", () =>
      handle(modules.ClientsController.uploadClientTicketAttachment, { body: claimed, params: { id: "ticket-1" } })],
    ["portal chat file", () =>
      handle(modules.ClientsController.uploadPortalChatFile, { body: claimed })],
    ["payment proof", () =>
      handle(modules.InvoicesController.recordPayment.bind(modules.InvoicesController), {
        body: { paymentStatus: "paid", proof: claimed }, params: { id: "invoice-1" },
      })],
    ["project file", () =>
      handle(validated(modules.projectFilesValidator, modules.ProjectFilesController.upload), {
        params: { projectId: "project-1" },
        file: { originalname: "page.html", mimetype: "text/html", buffer: HTML, size: HTML.length },
      })],
  ])("ignores the claimed type of a %s", async (_path, upload) => {
    const res = await upload();

    expect(res.statusCode).toBe(200);
    expectStored(OPAQUE, HTML);
  });

  it("ignores the type an import source claims for an attachment", async () => {
    modules.axios.get.mockResolvedValue({ data: HTML });

    const result = await modules.importTaskAttachments(
      { query: jest.fn(async () => ({ rows: [{ id: "attachment-1" }] })) },
      "task-1",
      { __jira_attachments: [{ url: "https://files.example.com/1", filename: "page.html", mimeType: "text/html" }] },
      { shouldImportAttachments: true, targetTeamId: "team-1", targetProjectId: "project-1", createdByUserId: "user-1" }
    );

    expect(result).toEqual({ attachments: 1, attachmentFailures: 0 });
    expectStored(OPAQUE, HTML);
  });

  it("stores the converted avatar as a WebP image", async () => {
    const res = await handle(
      validated(modules.imageToWebp, modules.AttachmentController.createAvatarAttachment),
      { body: { file: dataUrl(PNG, "text/html") } }
    );

    expect(res.body).toMatchObject({ done: true });
    if (provider === "s3") expect(commands("PutObjectCommand")[0].input.ContentType).toBe("image/webp");
    else expect(filesOnDisk()[0]).toMatch(/\.webp$/);
  });

  describe("image fields", () => {
    const service = (content: Buffer, mime: string) => ({
      name: "Design",
      imageData: dataUrl(content, mime),
      imageName: "cover.png",
      imageType: "image/png",
    });

    const fields: Array<[string, (content: Buffer, mime: string) => Promise<any>]> = [
      ["organization logo", (content, mime) =>
        handle(modules.OrganizationController.uploadOrganizationLogo, { body: { logoData: dataUrl(content, mime) } })],
      ["client portal logo", (content, mime) =>
        handle(modules.SettingsController.uploadLogo, { body: { logoData: dataUrl(content, mime) } })],
      ["new service image", (content, mime) =>
        handle(modules.ClientsController.createClientService, { body: service(content, mime) })],
      ["changed service image", (content, mime) =>
        handle(modules.ClientsController.updateClientService, { body: service(content, mime), params: { id: "s-1" } })],
      ["new portal service image", (content, mime) =>
        handle(modules.ServicesController.createOrganizationService.bind(modules.ServicesController), {
          body: service(content, mime), organizationId: "org-1",
        })],
      ["changed portal service image", (content, mime) =>
        handle(modules.ServicesController.updateOrganizationService.bind(modules.ServicesController), {
          body: service(content, mime), organizationId: "org-1", params: { id: "s-1" },
        })],
    ];

    it.each(fields)("stores a verified %s with the type of its bytes", async (_field, upload) => {
      // A portal client may only send an image prefix; the others may send anything.
      await upload(PNG, "text/html");

      expectStored("image/png", PNG);
    });

    it.each(fields)("rejects a %s that is not an image", async (_field, upload) => {
      const res = await upload(HTML, "image/png");

      expect(res.statusCode).toBe(400);
      expectNothingStored();
    });

    const avatar = (content: Buffer) =>
      handle(modules.ClientPortalAttachmentController.uploadFile, {
        body: { fileData: dataUrl(content, "image/jpeg"), fileName: "me.png", fileType: "image/jpeg", purpose: "avatar" },
        clientId: "client-1",
        organizationId: "org-1",
      });

    it("takes a portal avatar's type from its bytes", async () => {
      await avatar(PNG);

      expectStored("image/png", PNG);
    });

    it("rejects a portal avatar that is not an image", async () => {
      const res = await avatar(HTML);

      expect(res.statusCode).toBe(400);
      expectNothingStored();
    });
  });

  describe("direct uploads", () => {
    /** Puts the object a browser would have sent straight to storage. */
    const upload = (key: string, content: Buffer) => {
      uploaded = content;
      if (provider === "local") {
        const file = path.join(storageDir(), key);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
      }
    };

    const pendingRow = (type: string) => {
      const row = {
        id: "file-1", name: `file.${type}`, type, size: 1, task_id: "task-1", project_id: "project-1",
        team_id: "team-1", created_at: new Date().toISOString(),
      };
      modules.db.query.mockImplementation(async (sql: string, params: any[]) =>
        /FROM (task_attachments|project_files)\b/.test(sql) ? { rows: [row], rowCount: 1 } : defaultQuery(sql, params));
    };

    /** Whether a confirm request went on to update its record. */
    const recordUpdated = () =>
      [modules.db.query, modules.db.pool.query, dbClient.query].some(query =>
        query.mock.calls.some(([sql]: [unknown]) =>
          /^\s*UPDATE (task_attachments|project_files|project_file_versions)\b/.test(String(sql))));

    const confirmations: Array<[string, (type: string, content: Buffer) => Promise<void>]> = [
      ["task attachment", async (type, content) => {
        pendingRow(type);
        upload(`${modules.storage.getKey("team-1", "project-1", "file-1", type)}`, content);
        await handle(modules.AttachmentController.confirmTaskAttachment, {
          body: { file_id: "file-1", task_id: "task-1" },
        });
      }],
      ["project file", async (type, content) => {
        pendingRow(type);
        upload(modules.storage.getProjectFileStorageKey("team-1", "project-1", "file-1", type), content);
        await handle(modules.ProjectFilesController.confirm, {
          body: { file_id: "file-1" }, params: { projectId: "project-1" },
        });
      }],
      ["portal file", async (type, content) => {
        pendingRow(type);
        upload(modules.storage.getProjectFileStorageKey("team-1", "project-1", "file-1", type), content);
        // Only the storage step is under test; the database work after it is not mocked.
        await modules.portalFiles.confirmPortalFile({
          teamId: "team-1", projectId: "project-1", fileId: "file-1",
          uploader: { side: "team", userId: "user-1", name: "User" }, actor: {},
        }).catch(() => undefined);
      }],
      ["portal file version", async (type, content) => {
        const key = `uploads/version-1.${type}`;
        modules.db.query.mockImplementation(async (sql: string, params: any[]) =>
          sql.includes("FROM project_file_versions")
            ? { rows: [{ id: "version-1", storage_key: key, created_at: new Date().toISOString() }], rowCount: 1 }
            : defaultQuery(sql, params));
        upload(key, content);
        await modules.portalFiles.confirmFileVersion({
          teamId: "team-1", fileId: "file-1", versionId: "version-1", actor: {},
        }).catch(() => undefined);
      }],
    ];

    describe.each(confirmations)("confirming a %s", (_path, confirm) => {
      it.each([
        ["png", PNG, "image/png"],
        ["png", HTML, OPAQUE],
        ["html", HTML, OPAQUE],
      ])("sets the checked type on a .%s upload (case %#)", async (type, content, storedType) => {
        await confirm(type, content);

        expect(recordUpdated()).toBe(true);
        if (provider === "local") {
          // Local storage keeps no type; the bytes stay as uploaded.
          expectStored(storedType, content);
          expect(s3Send).not.toHaveBeenCalled();
          return;
        }
        const copies = commands("CopyObjectCommand");
        expect(copies).toHaveLength(1);
        expect(copies[0].input).toMatchObject({ MetadataDirective: "REPLACE", ContentType: storedType });
      });

      it("replaces an SVG with its sanitized form", async () => {
        await confirm("svg", SVG);

        const stored = provider === "local"
          ? fs.readFileSync(filesOnDisk()[0])
          : commands("PutObjectCommand")[0].input.Body;
        expect(stored.toString()).not.toContain("script");
        if (provider === "s3") expect(commands("PutObjectCommand")[0].input.ContentType).toBe("image/svg+xml");
      });

      if (provider === "s3") {
        it("does not accept the upload when storage cannot set its type", async () => {
          const answer = s3Send.getMockImplementation()!;
          s3Send.mockImplementation(async (command: any) => {
            if (command.constructor.name === "CopyObjectCommand") throw new Error("copy refused");
            return answer(command);
          });

          await confirm("png", PNG);

          expect(commands("CopyObjectCommand")).toHaveLength(1);
          expect(recordUpdated()).toBe(false);
        });
      }
    });

    if (provider === "s3") {
      it("leaves an SVG over the sanitize limit as a plain download", async () => {
        const size = modules.storage.MAX_DIRECT_SVG_BYTES + 1;

        expect(await modules.storage.applyStoredContentType("uploads/file-1.svg", size)).toBe(size);
        expect(commands("PutObjectCommand")).toHaveLength(0);
        expect(commands("CopyObjectCommand")[0].input.ContentType).toBe(OPAQUE);
      });


      it("signs the opaque type into the upload URL", async () => {
        const url = new URL(await modules.storage.createPresignedUploadUrl("uploads/file-1.html"));

        expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-type;host");
      });
    }
  });
});

describe("confirming a direct upload on Azure storage", () => {
  const originalEnv = process.env;
  let storage: any;
  let blockBlob: any;
  let blob: Buffer;
  let blobType: string | undefined;

  beforeAll(() => {
    process.env = {
      ...originalEnv,
      STORAGE_PROVIDER: "azure",
      AZURE_STORAGE_ACCOUNT_NAME: "account",
      AZURE_STORAGE_ACCOUNT_KEY: "a2V5",
    };
    jest.isolateModules(() => {
      blockBlob = require("@azure/storage-blob").BlockBlobClient.prototype;
      storage = require("../shared/storage");
    });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  beforeEach(() => {
    blobType = undefined;
    // Like the SDK, which fails when asked for more bytes than the blob has.
    jest.spyOn(blockBlob, "downloadToBuffer").mockImplementation((async (offset: number, count: number) => {
      if (offset + count > blob.length) throw new Error("Stream drains before getting enough data needed");
      return blob.subarray(offset, offset + count);
    }) as any);
    jest.spyOn(blockBlob, "setHTTPHeaders").mockImplementation((async (headers: any) => {
      blobType = headers.blobContentType;
    }) as any);
    jest.spyOn(blockBlob, "uploadData").mockImplementation((async (content: Buffer, options: any) => {
      blob = content;
      blobType = options.blobHTTPHeaders.blobContentType;
    }) as any);
  });

  it.each([
    ["txt", Buffer.from("hello"), "text/plain"],
    ["txt", Buffer.alloc(0), "text/plain"],
    ["png", PNG, "image/png"],
    ["png", HTML, OPAQUE],
    ["svg", SVG, "image/svg+xml"],
  ])("sets the checked type on a short .%s upload (case %#)", async (extension, content, type) => {
    blob = content;

    const size = await storage.applyStoredContentType(`uploads/file-1.${extension}`, content.length);

    expect(size).toBe(blob.length);
    expect(blobType).toBe(type);
    if (extension === "svg") expect(blob.toString()).not.toContain("script");
  });
});
