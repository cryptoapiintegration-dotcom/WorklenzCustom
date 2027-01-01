/**
 * Comment attachments through the real router, validators, controller and storage layer:
 * with local storage on a real directory, and with S3 behind a mocked client.
 */
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { AddressInfo } from "net";

import { closeServer, listen, requestJson } from "./utils/http-request";

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn(), connect: jest.fn() } }));
jest.mock("../middlewares/verify-task-access", () => {
  const pass = () => (_req: unknown, _res: unknown, next: () => void) => next();
  return {
    __esModule: true,
    default: pass,
    commentExistsOr404: pass,
    rejectGuestViaComment: pass,
    verifyTaskAccessViaComment: pass,
    verifyTaskAccessViaCommentAttachment: pass,
    verifyNonGuestTaskAccess: pass,
    verifyTaskRolePermission: pass,
  };
});
jest.mock("../middlewares/verify-workspace-refs", () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { __esModule: true, useTaskOfComment: pass, verifyCommentUpdateRefs: pass, verifyNewCommentRefs: pass };
});
jest.mock("../shared/email-notifications", () => ({ __esModule: true, sendTaskComment: jest.fn() }));
jest.mock("../services/notifications/notifications.service", () => ({
  __esModule: true,
  NotificationsService: { createNotification: jest.fn(), sendNotification: jest.fn() },
}));
jest.mock("../services/external-notifications.service", () => ({ __esModule: true, ExternalNotificationsService: {} }));
jest.mock("../services/activity-logs/activity-logs.service", () => ({
  __esModule: true,
  logCommentActivity: jest.fn(),
}));
jest.mock("../services/webhooks/domain-event-emitter", () => ({
  __esModule: true,
  DomainEventEmitter: { resolveTeamIdByProject: jest.fn(), buildActorFromRequest: jest.fn(), emit: jest.fn() },
}));
jest.mock("../shared/url-extractor", () => ({
  __esModule: true,
  syncCommentLinks: jest.fn(),
  deleteCommentLinks: jest.fn(),
}));
jest.mock("../shared/io", () => ({ __esModule: true, IO: { getInstance: jest.fn(() => null) } }));
jest.mock("../cron_jobs/helpers", () => ({ __esModule: true, getBaseUrl: jest.fn(() => "http://localhost") }));

const S3_PUBLIC_URL = "http://s3.test/bucket";
// 1x1 PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpcXQAAAABJRU5ErkJggg==",
  "base64"
);
const attachment = (file_name: string, content: Buffer = PNG, mime = "image/png") => ({
  file_name,
  file: `data:${mime};base64,${content.toString("base64")}`,
  size: content.length,
  project_id: "project-1",
});

const keyOf = (index: number, type = "png") =>
  `local-server/team-1/project-1/task-1/comment-1/attachment-${index}.${type}`;

/** A database that remembers the attachment rows of the one comment being created. */
function fakeDatabase(db: any) {
  const statements: string[] = [];
  const rows: Array<{ id: string; type: string; name: string }> = [];

  const client = {
    release: jest.fn(),
    query: jest.fn(async (sql: string, params: any[] = []) => {
      statements.push(sql.trim());
      if (sql.includes("create_task_comment"))
        return { rows: [{ comment: { id: "comment-1", task_name: "Task", project_id: "project-1" } }] };
      if (sql.includes("INSERT INTO task_comment_attachments")) {
        const row = { id: `attachment-${rows.length + 1}`, type: params[1], name: params[0] };
        rows.push(row);
        return { rows: [row] };
      }
      if (sql.includes("INSERT INTO task_comments")) return { rows: [{ id: "comment-1" }] };
      return { rows: [] };
    }),
  };
  db.connect.mockImplementation(async () => client);
  db.query.mockImplementation(async (sql: string) => {
    if (sql.includes("get_task_assignees")) return { rows: [{ assignees: [] }] };
    // Comment list: the database builds "/team/project/task/comment/id.type".
    if (sql.includes("AS reactions"))
      return {
        rows: [{
          id: "comment-1",
          mentions: [],
          attachments: rows.map((row) => ({
            ...row,
            size: PNG.length,
            url: `/team-1/project-1/task-1/comment-1/${row.id}.${row.type}`,
          })),
        }],
      };
    if (sql.includes("FROM task_comment_attachments") && sql.includes("team_id = $2"))
      return {
        rows: [{ team_id: "team-1", project_id: "project-1", task_id: "task-1", comment_id: "comment-1", id: "attachment-1", type: "png" }],
      };
    return { rows: [{}] };
  });

  return { client, statements };
}

describe.each(["local", "s3"])("task comment attachments on %s storage", (provider) => {
  const originalEnv = process.env;
  let storageRoot: string;
  let server: http.Server;
  let db: any;
  let s3Client: any;
  let tasksController: any;
  let database: ReturnType<typeof fakeDatabase>;
  let s3Send: jest.SpyInstance;

  const storedPath = (key: string) => path.join(storageRoot, "storage", key);

  const post = (route: "" | "/attachment", attachments: unknown, extra: Record<string, unknown> = {}) =>
    requestJson(server, "POST", `/api/v1/task-comments${route}`, {
      body: { task_id: "task-1", content: "", attachments, ...extra },
    });

  const fetchFile = (url: string) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
      const { port } = server.address() as AddressInfo;
      http.get({ host: "127.0.0.1", port, path: url, agent: false }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      }).on("error", reject);
    });

  /** S3 commands the backend sent, as [command name, key]. */
  const sent = () => s3Send.mock.calls.map(([command]) => [command.constructor.name, command.input.Key]);

  const uploadedBytes = (key: string): Buffer =>
    provider === "local"
      ? fs.readFileSync(storedPath(key))
      : s3Send.mock.calls.find(([command]) => command.input.Key === key)![0].input.Body;

  beforeAll(async () => {
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "comment-storage-"));
    // The storage modules read their settings when they are first imported.
    process.env = {
      ...originalEnv,
      STORAGE_PROVIDER: provider,
      STORAGE_LOCAL_URL: "",
      S3_PUBLIC_URL,
      S3_ENDPOINT: "http://s3.test",
      S3_REGION: "us-east-1",
      S3_BUCKET: "bucket",
      S3_ACCESS_KEY_ID: "test",
      S3_SECRET_ACCESS_KEY: "test",
    };
    const cwd = jest.spyOn(process, "cwd").mockReturnValue(storageRoot);

    let app: any;
    jest.isolateModules(() => {
      const express = require("express");
      db = require("../config/db").default;
      s3Client = require("../shared/s3-client").s3Client;
      tasksController = require("../controllers/tasks-controller").default;
      const router = require("../routes/apis/task-comments-api-router").default;
      const localStorageStatic = require("../middlewares/local-storage-static").default;

      app = express();
      app.use(express.json());
      app.use((req: any, _res: unknown, next: () => void) => {
        req.user = { id: "user-1", team_id: "team-1", name: "User" };
        next();
      });
      app.use("/api/v1/task-comments", router);
      app.use("/storage", ...localStorageStatic());
    });
    cwd.mockRestore();
    server = await listen(app);
  });

  afterAll(async () => {
    await closeServer(server);
    process.env = originalEnv;
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    fs.rmSync(path.join(storageRoot, "storage"), { recursive: true, force: true });
    jest.spyOn(process, "cwd").mockReturnValue(storageRoot);
    s3Send = jest.spyOn(s3Client, "send").mockImplementation(async () => ({}));
    database = fakeDatabase(db);
  });

  it.each(["", "/attachment"] as const)("uploads through POST /task-comments%s", async (route) => {
    const response = await post(route, [attachment("one.png"), attachment("two.png")]);

    expect(response.status).toBe(200);
    expect(response.body.done).toBe(true);
    expect(database.statements).toContain("COMMIT");
    expect(uploadedBytes(keyOf(1))).toEqual(PNG);
    expect(uploadedBytes(keyOf(2))).toEqual(PNG);
  });

  it("returns list and download URLs that serve the uploaded file", async () => {
    await post("", [attachment("one.png")]);

    const list = await requestJson(server, "GET", "/api/v1/task-comments/0b9b5f52-6a0f-4f0e-9a4e-1f2d3c4b5a69");
    const [{ url }] = list.body.body[0].attachments;
    const download = await requestJson(server, "GET", "/api/v1/task-comments/download?id=attachment-1&file=one.png");

    expect(download.status).toBe(200);
    if (provider === "local") {
      expect(url).toBe(`/storage/${keyOf(1)}`);
      expect(download.body.body.url).toBe(url);

      const file = await fetchFile(url);
      expect(file.status).toBe(200);
      expect(file.body).toEqual(PNG);
      expect(file.headers["content-type"]).toBe("image/png");
      expect(file.headers["content-security-policy"]).toBe("script-src 'none'; frame-ancestors 'self'");
      expect(file.headers["x-content-type-options"]).toBe("nosniff");
      expect(file.headers["x-frame-options"]).toBe("SAMEORIGIN");
    } else {
      expect(url).toBe(`${S3_PUBLIC_URL}/${keyOf(1)}`);
      expect(download.body.body.url).toContain(keyOf(1));
      expect(download.body.body.url).toContain("X-Amz-Signature=");
    }
  });

  it.each(["", "/attachment"] as const)(
    "answers 500 and removes the first file when the second fails on POST /task-comments%s",
    async (route) => {
      if (provider === "local") {
        // A directory where the second file should go makes the real write fail.
        fs.mkdirSync(storedPath(keyOf(2)), { recursive: true });
      } else {
        s3Send
          .mockImplementationOnce(async () => ({}))
          .mockImplementationOnce(async () => {
            throw new Error("storage is down");
          });
      }

      const response = await post(route, [attachment("one.png"), attachment("two.png")]);

      expect(response.status).toBe(500);
      expect(response.body).toMatchObject({ done: false, body: null, message: "Attachment upload failed" });
      expect(database.statements).not.toContain("COMMIT");
      expect(database.statements[database.statements.length - 1]).toBe("ROLLBACK");
      if (provider === "local") {
        expect(fs.existsSync(storedPath(keyOf(1)))).toBe(false);
      } else {
        expect(sent()).toContainEqual(["DeleteObjectCommand", keyOf(1)]);
      }
    }
  );

  it.each(["", "/attachment"] as const)("rejects blocked file types on POST /task-comments%s", async (route) => {
    const response = await post(route, [attachment("one.png"), attachment("run.sh", Buffer.from("rm"), "text/x-sh")]);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ done: false, message: "File type .sh is not allowed for security reasons." });
    expect(db.connect).not.toHaveBeenCalled();
    expect(s3Send).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(storageRoot, "storage"))).toBe(false);
  });

  const expectNothingStored = () => {
    expect(db.connect).not.toHaveBeenCalled();
    expect(s3Send).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(storageRoot, "storage"))).toBe(false);
  };

  describe.each(["", "/attachment"] as const)("file names on POST /task-comments%s", (route) => {
    it.each(["x.js/", "x.js\\", "x.html/", "x.svg/", ["x.js"]])("rejects the file name %j", async (fileName) => {
      const response = await post(route, [attachment(fileName as string, Buffer.from("alert(1)"), "text/javascript")]);

      expect(response.body).toMatchObject({ done: false, message: "Attachment file name is not allowed." });
      expectNothingStored();
    });

    it.each(["mjs", "ecma", "shtml", "xhtml", "xht", "MJS"])("rejects .%s files", async (extension) => {
      const response = await post(route, [attachment(`x.${extension}`, Buffer.from("alert(1)"), "text/plain")]);

      expect(response.body).toMatchObject({
        done: false,
        message: `File type .${extension.toLowerCase()} is not allowed for security reasons.`,
      });
      expectNothingStored();
    });

    it.each(["x:text/html", "DATA:text/html", " data:text/html"])(
      "ignores the content type claimed by a %j prefix",
      async (prefix) => {
        const response = await post(route, [
          { ...attachment("photo.png"), file: `${prefix};base64,${PNG.toString("base64")}` },
        ]);

        expect(response.body.done).toBe(true);
        expect(uploadedBytes(keyOf(1))).toEqual(PNG);
        if (provider === "s3") expect(s3Send.mock.calls[0][0].input.ContentType).toBe("image/png");
      }
    );

    it.each([
      ["png", "text/html", "image/png"],
      ["xsl", "text/xsl", "binary/octet-stream"],
      ["xsd", "application/xml", "binary/octet-stream"],
      ["rng", "application/xml", "binary/octet-stream"],
      ["xbl", "text/xml", "binary/octet-stream"],
      ["mml", "text/mathml", "binary/octet-stream"],
      ["unknown-type", "text/html", "binary/octet-stream"],
    ])("stores a .%s file sent as %s with the type %s", async (extension, sentType, storedType) => {
      const response = await post(route, [attachment(`file.${extension}`, PNG, sentType)]);

      expect(response.body.done).toBe(true);
      expect(uploadedBytes(keyOf(1, extension))).toEqual(PNG);
      if (provider === "s3") expect(s3Send.mock.calls[0][0].input.ContentType).toBe(storedType);
    });
  });

  it.each(["", "/attachment"] as const)("strips scripts from SVG on POST /task-comments%s", async (route) => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect/></svg>');

    const response = await post(route, [attachment("image.svg", svg, "image/svg+xml")]);

    expect(response.body.done).toBe(true);
    const stored = uploadedBytes(keyOf(1, "svg")).toString();
    expect(stored).toContain("<svg");
    expect(stored).not.toContain("script");
  });

  it("still accepts a comment without attachments", async () => {
    const response = await post("", undefined, { content: "Just text" });

    expect(response.body.done).toBe(true);
    expect(database.statements).toContain("COMMIT");
  });

  it("uploads task attachments to the configured storage", async () => {
    db.query.mockImplementation(async (_sql: string, params: any[]) => ({
      rows: [{ id: "attachment-1", type: "png", url: params[7] }],
    }));

    const ids = await tasksController.uploadAttachment([attachment("one.png")], "team-1", "user-1");

    expect(ids).toEqual(["attachment-1"]);
    expect(db.query.mock.calls[0][1][7]).toBe(
      provider === "local" ? "/storage/local-server" : `${S3_PUBLIC_URL}/local-server`
    );
    expect(uploadedBytes("local-server/team-1/project-1/attachment-1.png")).toEqual(PNG);
  });
});
