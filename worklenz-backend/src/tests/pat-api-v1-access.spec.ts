/**
 * A service token ("PAT", wlz_st_...) sent as `Authorization: Bearer` must drive the REST API without
 * a cookie or an X-CSRF-Token, read-only tokens must not write, and a token of one team must never
 * reach the data of another team.
 *
 * The real Express routers (tasks, sub-tasks, statuses, comments, dependencies, projects, project
 * members), their validators and the real authorization middlewares run behind the real
 * mcpBearerAuth and csrf-sync protection. Only the database, the session loader and the controller
 * bodies are replaced, so a 200 with `handler` in the body means the request passed every gate.
 */
process.env.WORKLENZ_DEPLOYMENT_MODE = "self_hosted";
process.env.FRONTEND_URL = "app.example.com";

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../redis/client", () => ({
  redisClient: { isOpen: false, get: jest.fn(), setEx: jest.fn(), del: jest.fn() },
}));
jest.mock("../shared/paddle-utils");
jest.mock("../passport/deserialize", () => ({ deserialize: jest.fn(), deserializeInTeam: jest.fn() }));
jest.mock("../mcp/rate-limit", () => ({ checkRateLimit: jest.fn() }));
jest.mock("../mcp/audit", () => ({ recordToolCall: jest.fn().mockResolvedValue(true) }));
jest.mock("../shared/project-role-permissions", () => ({
  checkProjectRolePermission: jest.fn().mockResolvedValue({ allowed: true }),
  checkTaskRolePermission: jest.fn().mockResolvedValue({ allowed: true }),
}));
jest.mock("../shared/assignee-task-scope", () => ({
  canUserAccessTaskDetail: jest.fn().mockResolvedValue(true),
  canUserEditTask: jest.fn().mockResolvedValue(true),
  TASK_ASSIGNEE_READONLY_CODE: "TASK_ASSIGNEE_READONLY",
  TASK_ASSIGNEE_RESTRICTED_CODE: "TASK_ASSIGNEE_RESTRICTED",
}));

jest.mock("../controllers/tasks-controller", () => jest.requireActual("./utils/controller-stub").stubController("TasksController"));
jest.mock("../controllers/tasks-controller-v2", () => jest.requireActual("./utils/controller-stub").stubController("TasksControllerV2"));
jest.mock("../controllers/task-list-columns-controller", () => jest.requireActual("./utils/controller-stub").stubController("TaskListColumnsController"));
jest.mock("../controllers/sub-tasks-controller", () => jest.requireActual("./utils/controller-stub").stubController("SubTasksController"));
jest.mock("../controllers/task-statuses-controller", () => jest.requireActual("./utils/controller-stub").stubController("TaskStatusesController"));
jest.mock("../controllers/task-comments-controller", () => jest.requireActual("./utils/controller-stub").stubController("TaskCommentsController"));
jest.mock("../controllers/task-dependencies-controller", () => jest.requireActual("./utils/controller-stub").stubController("TaskdependenciesController"));
jest.mock("../controllers/projects-controller", () => jest.requireActual("./utils/controller-stub").stubController("ProjectsController"));
jest.mock("../controllers/project-members-controller", () => jest.requireActual("./utils/controller-stub").stubController("ProjectMembersController"));
jest.mock("../controllers/project-status-category-order-controller", () => jest.requireActual("./utils/controller-stub").stubController("ProjectStatusCategoryOrderController"));
jest.mock("../controllers/reporting/progress-tracking/progress-tracking-controller", () => jest.requireActual("./utils/controller-stub").stubController("ProgressTrackingController"));
jest.mock("../routes/apis/project-files-api-router", () => jest.requireActual("./utils/controller-stub").stubRouter());
jest.mock("../routes/apis/project-links-api-router", () => jest.requireActual("./utils/controller-stub").stubRouter());
jest.mock("../routes/apis/project-saved-views-api-router", () => jest.requireActual("./utils/controller-stub").stubRouter());
jest.mock("../routes/apis/task-export-api-router", () => jest.requireActual("./utils/controller-stub").stubRouter());

import fs from "fs";
import http from "http";
import path from "path";
import { AddressInfo } from "net";
import express, { NextFunction, Request, Response } from "express";
import session from "express-session";
import { csrfSync } from "csrf-sync";

import db from "../config/db";
import { deserialize, deserializeInTeam } from "../passport/deserialize";
import { checkRateLimit } from "../mcp/rate-limit";
import { mcpBearerAuth, skipForMcp } from "../middlewares/mcp-bearer-auth";
import { SERVICE_TOKEN_PREFIX, hashToken } from "../mcp/tokens";
import tasksApiRouter from "../routes/apis/tasks-api-router";
import subTasksApiRouter from "../routes/apis/sub-tasks-api-router";
import statusesApiRouter from "../routes/apis/statuses-api-router";
import taskCommentsApiRouter from "../routes/apis/task-comments-api-router";
import taskDependenciesApiRouter from "../routes/apis/task-dependencies-api-router";
import projectsApiRouter from "../routes/apis/projects-api-router";
import projectMembersApiRouter from "../routes/apis/project-members-api-router";

const mockedDb = db as unknown as { query: jest.Mock };

const uuid = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const USER = uuid(1);
const TEAM_A = uuid(100);
const TEAM_B = uuid(200);
const PROJECT_A = uuid(101);
const PROJECT_B = uuid(201);
const TASK_A = uuid(102);
const TASK_A2 = uuid(103);
const TASK_B = uuid(202);
const TASK_B2 = uuid(203);
const COMMENT_A = uuid(104);
const COMMENT_B = uuid(204);
const DEPENDENCY_A = uuid(105);
const DEPENDENCY_B = uuid(205);
const STATUS_A = uuid(106);
const STATUS_B = uuid(206);
const MEMBER_A = uuid(107);
const MEMBER_B = uuid(207);
const LABEL_A = uuid(108);
const PHASE_A = uuid(109);
const PHASE_B = uuid(209);
const phaseProject: Record<string, string> = { [PHASE_A]: PROJECT_A, [PHASE_B]: PROJECT_B };
const LABEL_B = uuid(208);

const TOKEN_RW = `${SERVICE_TOKEN_PREFIX}read-write-token-team-a`;
const TOKEN_RO = `${SERVICE_TOKEN_PREFIX}read-only-token-team-a`;
const TOKENS: Record<string, string[]> = {
  [hashToken(TOKEN_RW)]: ["read", "write"],
  [hashToken(TOKEN_RO)]: ["read"],
};

const taskTeam: Record<string, { project: string; team: string }> = {
  [TASK_A]: { project: PROJECT_A, team: TEAM_A },
  [TASK_A2]: { project: PROJECT_A, team: TEAM_A },
  [TASK_B]: { project: PROJECT_B, team: TEAM_B },
  [TASK_B2]: { project: PROJECT_B, team: TEAM_B },
};
const projectTeam: Record<string, string> = { [PROJECT_A]: TEAM_A, [PROJECT_B]: TEAM_B };
const commentTask: Record<string, string> = { [COMMENT_A]: TASK_A, [COMMENT_B]: TASK_B };
const dependencyTask: Record<string, string> = { [DEPENDENCY_A]: TASK_A, [DEPENDENCY_B]: TASK_B };
const statusProject: Record<string, string> = { [STATUS_A]: PROJECT_A, [STATUS_B]: PROJECT_B };

const memberTeam: Record<string, string> = { [MEMBER_A]: TEAM_A, [MEMBER_B]: TEAM_B };
const labelTeam: Record<string, string> = { [LABEL_A]: TEAM_A, [LABEL_B]: TEAM_B };

const rows = (list: Array<Record<string, unknown>>) => ({ rows: list, rowCount: list.length });

/** A small in-memory stand-in for the tables the authorization middlewares read. */
const fakeDb = (rawSql: string, params: unknown[] = []) => {
  const sql = rawSql.replace(/\s+/g, " ");
  const [p0, p1, p2] = params as string[];

  if (sql.includes("FROM mcp_service_tokens st")) {
    const scopes = TOKENS[p0];
    return rows(scopes
      ? [{ id: "st-1", user_id: USER, team_id: TEAM_A, organization_id: "org-1", scopes, client_name: "Integration" }]
      : []);
  }
  if (sql.startsWith("UPDATE mcp_service_tokens")) return rows([]);

  // verifyProjectAccess
  if (sql.includes("FROM team_members WHERE user_id = $1 AND team_id = $2 AND active = TRUE")) return rows([{ "?column?": 1 }]);
  if (sql.includes("SELECT team_id FROM projects WHERE id = $1")) {
    return rows(projectTeam[p0] ? [{ team_id: projectTeam[p0] }] : []);
  }
  // verifyTaskAccess: task -> project -> team
  if (sql.includes("SELECT t.project_id, p.team_id AS project_team_id FROM tasks t")) {
    const task = taskTeam[p0];
    return rows(task ? [{ project_id: task.project, project_team_id: task.team }] : []);
  }
  // verifyNonGuestTaskAccess / verifyNonGuestProjectAccess (token requests carry the team as $3)
  if (sql.includes("FROM tasks t INNER JOIN projects p ON t.project_id = p.id") && sql.includes("p.team_id = $3")) {
    return rows(taskTeam[p0]?.team === p2 ? [{ "?column?": 1 }] : []);
  }
  if (sql.includes("FROM projects p") && sql.includes("p.team_id = $3") && sql.includes("WHERE p.id = $1")) {
    return rows(projectTeam[p0] === p2 ? [{ "?column?": 1 }] : []);
  }
  // verifyBulkMembersBody / verifyBulkLabelsBody / verifyBulkStatusBody (body ids must be in scope)
  if (sql.includes("SELECT DISTINCT t.project_id")) {
    const projects = new Set((p0 as unknown as string[]).filter((id) => taskTeam[id]?.team === p1).map((id) => taskTeam[id].project));
    return rows(Array.from(projects).map((project_id) => ({ project_id })));
  }
  if (sql.includes("FROM team_members WHERE id = ANY")) {
    return rows((p0 as unknown as string[]).filter((id) => memberTeam[id] === p1).map((id) => ({ id })));
  }
  if (sql.includes("FROM team_labels WHERE id = ANY")) {
    return rows((p0 as unknown as string[]).filter((id) => labelTeam[id] === p1).map((id) => ({ id })));
  }
  if (sql.includes("AND NOT EXISTS (SELECT 1 FROM task_statuses")) {
    const outside = (p0 as unknown as string[]).filter((id) => taskTeam[id]?.project !== statusProject[p1]);
    return rows(outside.map(() => ({ "?column?": 1 })));
  }
  if (sql.includes("AND NOT EXISTS (SELECT 1 FROM project_phases")) {
    const outside = (p0 as unknown as string[]).filter((id) => taskTeam[id]?.project !== phaseProject[p1]);
    return rows(outside.map(() => ({ "?column?": 1 })));
  }
  // verifyBulkTaskAccess
  if (sql.includes("WHERE t.id = ANY($1::UUID[]) AND p.team_id = $2")) {
    return rows((p0 as unknown as string[]).filter((id) => taskTeam[id]?.team === p1).map((id) => ({ id })));
  }
  if (sql.includes("SELECT DISTINCT project_id FROM tasks")) {
    return rows((p0 as unknown as string[]).map((id) => ({ project_id: taskTeam[id]?.project })));
  }
  // verifyTaskAccessViaComment / ViaDependency
  if (sql.includes("FROM task_comments tc") && sql.includes("p.team_id = $2")) {
    const task = commentTask[p0];
    return rows(task && taskTeam[task].team === p1 ? [{ task_id: task }] : []);
  }
  if (sql.includes("FROM task_dependencies td") && sql.includes("p.team_id = $2")) {
    const task = dependencyTask[p0];
    return rows(task && taskTeam[task].team === p1 ? [{ task_id: task }] : []);
  }
  // requireStatusPermission
  if (sql.includes("SELECT project_id FROM task_statuses WHERE id = $1")) {
    return rows(statusProject[p0] ? [{ project_id: statusProject[p0] }] : []);
  }
  // getProjectAccess (requireProjectPermission): the owner of the project's own team
  if (sql.includes("p.team_id AS project_team_id")) {
    return rows(projectTeam[p0]
      ? [{ team_role: "Owner", is_guest: false, active: true, access_level: null, finance_access: false, is_project_member: true, project_team_id: projectTeam[p0] }]
      : []);
  }
  // verify-workspace-refs: ids of the body must be in the scope of the written task, project or workspace
  if (sql.startsWith("SELECT project_id FROM tasks WHERE id = $1")) {
    return rows(taskTeam[p0] ? [{ project_id: taskTeam[p0].project }] : []);
  }
  const inScope = (predicate: (id: string) => boolean) =>
    rows((p1 as unknown as string[]).filter(predicate).map((id) => ({ id })));
  if (sql.includes("FROM team_members tm JOIN projects p")) return inScope((id) => memberTeam[id] === projectTeam[p0]);
  if (sql.startsWith("SELECT id FROM task_statuses WHERE project_id = $1")) return inScope((id) => statusProject[id] === p0);
  if (sql.startsWith("SELECT id FROM tasks WHERE project_id = $1")) return inScope((id) => taskTeam[id]?.project === p0);
  if (sql.includes("JOIN tasks r ON r.project_id = rp.id")) return inScope((id) => taskTeam[id]?.team === taskTeam[p0]?.team);
  throw new Error(`Unexpected query in PAT spec: ${sql.slice(0, 200)}`);
};

const sessionUser = { id: USER, team_id: TEAM_A, owner: true, is_admin: true, is_guest: false, subscription_type: "FREE" };

const buildApp = () => {
  const app = express();
  app.use(express.json());
  // Same order as src/app.ts: bearer auth first, then session and CSRF skipped for bearer requests.
  app.use(mcpBearerAuth);
  app.use(skipForMcp(session({ secret: "test", resave: false, saveUninitialized: false })));
  const { csrfSynchronisedProtection } = csrfSync({
    getTokenFromRequest: (req: Request) => req.headers["x-csrf-token"] as string,
  });
  app.use(skipForMcp((req: Request, res: Response, next: NextFunction) => csrfSynchronisedProtection(req, res, next)));
  const apiGate = (req: Request, res: Response, next: NextFunction) =>
    (req as unknown as { user?: unknown }).user ? next() : res.status(401).send({ done: false, code: "no_session" });
  const api = express.Router();
  api.use("/tasks", tasksApiRouter);
  api.use("/sub-tasks", subTasksApiRouter);
  api.use("/statuses", statusesApiRouter);
  api.use("/task-comments", taskCommentsApiRouter);
  api.use("/task-dependencies", taskDependenciesApiRouter);
  api.use("/projects", projectsApiRouter);
  api.use("/project-members", projectMembersApiRouter);
  app.use("/api/v1", apiGate, api);
  app.use((err: { status?: number; message?: string }, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err.status ?? 500).send({ done: false, error: err.message });
  });
  return app;
};

let server: http.Server;
let baseUrl: string;

interface ICall {
  status: number;
  body: { done?: boolean; handler?: string; body?: { code?: string }; code?: string };
  sentHeaders: string[];
}

const call = async (
  method: string,
  url: string,
  { token, body, headers = {} }: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<ICall> => {
  // Deliberately no cookie and no X-CSRF-Token unless the case adds them.
  const sentHeaders = { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } as Record<string, string>;
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { "content-type": "application/json", ...sentHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: ICall["body"] = {};
  try { parsed = JSON.parse(text); } catch { /* HTML error page */ }
  return { status: response.status, body: parsed, sentHeaders: Object.keys(sentHeaders).map((h) => h.toLowerCase()) };
};

beforeAll(async () => {
  server = buildApp().listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  // The middlewares log every refused cross-team access; keep the test output readable.
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  mockedDb.query.mockReset();
  mockedDb.query.mockImplementation(async (sql: string, params?: unknown[]) => fakeDb(sql, params));
  (deserialize as jest.Mock).mockReset().mockImplementation((_u, done) => done(null, { ...sessionUser }));
  (deserializeInTeam as jest.Mock).mockReset();
  (checkRateLimit as jest.Mock).mockReset();
});

/** The request passed every gate and was handled by `controller` (the specific method is not the point). */
const taskBody = (extra: Record<string, unknown> = {}) => ({
  name: "Task", priority_id: uuid(8), status_id: STATUS_A, project_id: PROJECT_A, ...extra,
});
const projectBody = (extra: Record<string, unknown> = {}) => ({
  name: "Project", key: "PRJ", color_code: "#70a6f3", status_id: uuid(7), ...extra,
});

const reached = (c: ICall, controller: string) => {
  expect({ status: c.status, handler: c.body.handler?.split(".")[0], body: c.status === 200 ? undefined : c.body })
    .toEqual({ status: 200, handler: controller, body: undefined });
};
/** The request was stopped by the bulk body-reference checks (400) before reaching the controller. */
const rejected = (c: ICall) => {
  expect(c.status).toBe(400);
  expect(c.body.handler).toBeUndefined();
};
const refused = (c: ICall) => {
  expect([403, 404]).toContain(c.status);
  expect(c.body.handler).toBeUndefined();
};

describe("PAT (wlz_st_) access to /api/v1 without cookie or CSRF header", () => {
  describe("write token", () => {
    it("creates a task", async () => {
      const c = await call("POST", "/api/v1/tasks", { token: TOKEN_RW, body: { name: "New task", project_id: PROJECT_A } });
      reached(c, "TasksController");
      expect(c.sentHeaders).not.toContain("cookie");
      expect(c.sentHeaders).not.toContain("x-csrf-token");
    });

    it("creates a quick task and a subtask", async () => {
      reached(await call("POST", "/api/v1/tasks/quick-task", { token: TOKEN_RW, body: { name: "Quick", project_id: PROJECT_A } }), "TasksController");
      reached(await call("POST", "/api/v1/tasks", { token: TOKEN_RW, body: { name: "Child", project_id: PROJECT_A, parent_task_id: TASK_A } }), "TasksController");
    });

    it("updates a task, including its assignees", async () => {
      reached(await call("PUT", `/api/v1/tasks/${TASK_A}`, { token: TOKEN_RW, body: taskBody({ name: "Renamed" }) }), "TasksController");
      reached(await call("PUT", `/api/v1/tasks/${TASK_A}`, { token: TOKEN_RW, body: taskBody({ assignees: [MEMBER_A] }) }), "TasksController");
    });

    it("changes the assignees of several tasks through the bulk endpoint", async () => {
      const c = await call("PUT", "/api/v1/tasks/bulk/members", { token: TOKEN_RW, body: { tasks: [TASK_A, TASK_A2], members: [{ id: MEMBER_A }] } });
      reached(c, "TasksController");
    });

    it("assigns a label and changes the status of several tasks through the bulk endpoints", async () => {
      reached(await call("PUT", "/api/v1/tasks/bulk/label", { token: TOKEN_RW, body: { tasks: [TASK_A, TASK_A2], labels: [{ id: LABEL_A }] } }), "TasksController");
      reached(await call("PUT", "/api/v1/tasks/bulk/status", { token: TOKEN_RW, body: { tasks: [TASK_A, TASK_A2], status_id: STATUS_A } }), "TasksController");
    });

    it("changes the phase of several tasks through the bulk endpoint", async () => {
      reached(await call("PUT", "/api/v1/tasks/bulk/phase", { token: TOKEN_RW, body: { tasks: [TASK_A, TASK_A2], phase_id: PHASE_A } }), "TasksController");
    });

    it("changes the status of a task", async () => {
      reached(await call("PUT", `/api/v1/tasks/status/${STATUS_A}/${TASK_A}`, { token: TOKEN_RW, body: { project_id: PROJECT_A } }), "TasksController");
    });

    it("creates a comment", async () => {
      const c = await call("POST", "/api/v1/task-comments", { token: TOKEN_RW, body: { task_id: TASK_A, content: "Looks good" } });
      reached(c, "TaskCommentsController");
    });

    it("creates and deletes a dependency", async () => {
      reached(await call("POST", "/api/v1/task-dependencies", { token: TOKEN_RW, body: { task_id: TASK_A, related_task_id: TASK_A2, dependency_type: "blocked_by" } }), "TaskdependenciesController");
      reached(await call("DELETE", `/api/v1/task-dependencies/${DEPENDENCY_A}`, { token: TOKEN_RW }), "TaskdependenciesController");
    });

    it("updates a project", async () => {
      reached(await call("PUT", `/api/v1/projects/${PROJECT_A}`, { token: TOKEN_RW, body: projectBody({ name: "Renamed project" }) }), "ProjectsController");
    });

    it("manages statuses of its own project", async () => {
      reached(await call("POST", "/api/v1/statuses", { token: TOKEN_RW, body: { name: "QA", project_id: PROJECT_A, category_id: uuid(9) } }), "TaskStatusesController");
      reached(await call("PUT", `/api/v1/statuses/${STATUS_A}`, { token: TOKEN_RW, body: { name: "Done", project_id: PROJECT_A, category_id: uuid(9) } }), "TaskStatusesController");
    });

    it("reads subtasks", async () => {
      reached(await call("GET", `/api/v1/sub-tasks/${TASK_A}`, { token: TOKEN_RW }), "SubTasksController");
    });
  });

  describe("the same requests without a token", () => {
    it("are not served as anonymous API calls, so the bearer token is what grants access", async () => {
      const noToken = await call("POST", "/api/v1/tasks", { body: { name: "New task", project_id: PROJECT_A } });
      expect(noToken.body.handler).toBeUndefined();
      expect([401, 403]).toContain(noToken.status);
    });

    it("are stopped by CSRF protection when they arrive as cookie-session writes", async () => {
      const c = await call("POST", "/api/v1/tasks", { headers: { cookie: "connect.sid=forged" }, body: { name: "x", project_id: PROJECT_A } });
      expect(c.body.handler).toBeUndefined();
      expect(c.status).toBe(403);
    });
  });

  describe("read-only token", () => {
    it("reads but gets 403 insufficient_scope on writes", async () => {
      reached(await call("GET", `/api/v1/sub-tasks/${TASK_A}`, { token: TOKEN_RO }), "SubTasksController");
      reached(await call("GET", `/api/v1/projects/${PROJECT_A}`, { token: TOKEN_RO }), "ProjectsController");

      const writes: Array<[string, string, unknown]> = [
        ["POST", "/api/v1/tasks", { name: "x", project_id: PROJECT_A }],
        ["PUT", `/api/v1/tasks/${TASK_A}`, taskBody()],
        ["PUT", "/api/v1/tasks/bulk/members", { tasks: [TASK_A], members: [] }],
        ["POST", "/api/v1/task-comments", { task_id: TASK_A, content: "x" }],
        ["POST", "/api/v1/task-dependencies", { task_id: TASK_A, related_task_id: TASK_A2 }],
        ["DELETE", `/api/v1/task-dependencies/${DEPENDENCY_A}`, undefined],
        ["PUT", `/api/v1/projects/${PROJECT_A}`, projectBody()],
        ["POST", "/api/v1/statuses", { name: "x", project_id: PROJECT_A, category_id: uuid(9) }],
        ["DELETE", `/api/v1/statuses/${STATUS_A}`, undefined],
      ];
      for (const [method, url, body] of writes) {
        const c = await call(method, url, { token: TOKEN_RO, body });
        expect({ method, url, status: c.status, code: c.body.body?.code, handler: c.body.handler })
          .toEqual({ method, url, status: 403, code: "insufficient_scope", handler: undefined });
      }
    });
  });

  describe("cross-team isolation (token of team A, data of team B)", () => {
    it("cannot read a task or project of another team", async () => {
      refused(await call("GET", `/api/v1/sub-tasks/${TASK_B}`, { token: TOKEN_RW }));
      refused(await call("GET", `/api/v1/sub-tasks/names/${TASK_B}`, { token: TOKEN_RW }));
      refused(await call("GET", `/api/v1/task-comments/${TASK_B}`, { token: TOKEN_RW }));
      refused(await call("GET", `/api/v1/task-dependencies/${TASK_B}`, { token: TOKEN_RW }));
      refused(await call("GET", `/api/v1/projects/${PROJECT_B}`, { token: TOKEN_RW }));
      refused(await call("GET", `/api/v1/projects/members/${PROJECT_B}`, { token: TOKEN_RW }));
      refused(await call("GET", `/api/v1/tasks/project/${PROJECT_B}`, { token: TOKEN_RW }));
      refused(await call("GET", `/api/v1/tasks/kanban/${PROJECT_B}`, { token: TOKEN_RW }));
      refused(await call("GET", `/api/v1/tasks/assignees/${PROJECT_B}`, { token: TOKEN_RW }));
      refused(await call("GET", `/api/v1/tasks/info?task_id=${TASK_B}`, { token: TOKEN_RW }));
      refused(await call("GET", `/api/v1/task-comments/resolve/${COMMENT_B}`, { token: TOKEN_RW }));
    });

    it("cannot mutate a task, comment, dependency, status or project of another team", async () => {
      refused(await call("PUT", `/api/v1/tasks/${TASK_B}`, { token: TOKEN_RW, body: taskBody({ name: "hijacked", project_id: PROJECT_B }) }));
      refused(await call("PUT", `/api/v1/tasks/${TASK_B}`, { token: TOKEN_RW, body: taskBody({ assignees: [MEMBER_A], project_id: PROJECT_B }) }));
      refused(await call("DELETE", `/api/v1/tasks/${TASK_B}`, { token: TOKEN_RW }));
      refused(await call("PUT", `/api/v1/tasks/status/${STATUS_A}/${TASK_B}`, { token: TOKEN_RW, body: { project_id: PROJECT_B } }));
      refused(await call("PUT", "/api/v1/tasks/bulk/members", { token: TOKEN_RW, body: { tasks: [TASK_B], members: [{ id: MEMBER_A }] } }));
      refused(await call("PUT", "/api/v1/tasks/bulk/delete", { token: TOKEN_RW, body: { tasks: [TASK_A, TASK_B] } }));
      refused(await call("POST", "/api/v1/tasks/convert-to-subtask", { token: TOKEN_RW, body: { id: TASK_B, project_id: PROJECT_B, parent_task_id: TASK_B2, group_by: "status" } }));
      refused(await call("POST", "/api/v1/tasks/move-subtask", { token: TOKEN_RW, body: { id: TASK_B, project_id: PROJECT_B, parent_task_id: TASK_B2 } }));
      refused(await call("POST", "/api/v1/tasks", { token: TOKEN_RW, body: { name: "x", project_id: PROJECT_B } }));
      refused(await call("POST", "/api/v1/tasks/quick-task", { token: TOKEN_RW, body: { name: "x", project_id: PROJECT_B } }));
      refused(await call("POST", "/api/v1/task-comments", { token: TOKEN_RW, body: { task_id: TASK_B, content: "x" } }));
      refused(await call("PUT", `/api/v1/task-comments/${COMMENT_B}`, { token: TOKEN_RW, body: { task_id: TASK_B, content: "x" } }));
      refused(await call("PUT", `/api/v1/task-comments/reaction/${COMMENT_B}`, { token: TOKEN_RW, body: { reaction_type: "like" } }));
      refused(await call("POST", "/api/v1/task-dependencies", { token: TOKEN_RW, body: { task_id: TASK_B, related_task_id: TASK_B2, dependency_type: "blocked_by" } }));
      refused(await call("DELETE", `/api/v1/task-dependencies/${DEPENDENCY_B}`, { token: TOKEN_RW }));
      refused(await call("PUT", `/api/v1/projects/${PROJECT_B}`, { token: TOKEN_RW, body: projectBody({ name: "hijacked" }) }));
      refused(await call("POST", "/api/v1/statuses", { token: TOKEN_RW, body: { name: "x", project_id: PROJECT_B, category_id: uuid(9) } }));
      refused(await call("PUT", `/api/v1/statuses/${STATUS_B}`, { token: TOKEN_RW, body: { name: "x", project_id: PROJECT_B, category_id: uuid(9) } }));
      refused(await call("DELETE", `/api/v1/statuses/${STATUS_B}`, { token: TOKEN_RW }));
    });

    it("cannot point the bulk endpoints at a project, member, label, status or phase of another team", async () => {
      // A team A task is authorised, but the other ids in the body are not the caller's.
      rejected(await call("PUT", "/api/v1/tasks/bulk/members", { token: TOKEN_RW, body: { tasks: [TASK_A], project_id: PROJECT_B, members: [{ id: MEMBER_A }] } }));
      rejected(await call("PUT", "/api/v1/tasks/bulk/members", { token: TOKEN_RW, body: { tasks: [TASK_A], project_id: PROJECT_A, members: [{ id: MEMBER_B }] } }));
      rejected(await call("PUT", "/api/v1/tasks/bulk/members", { token: TOKEN_RW, body: { tasks: [TASK_A], project_id: PROJECT_A, members: [{ id: "not-a-uuid" }] } }));
      rejected(await call("PUT", "/api/v1/tasks/bulk/label", { token: TOKEN_RW, body: { tasks: [TASK_A], labels: [{ id: LABEL_B }] } }));
      rejected(await call("PUT", "/api/v1/tasks/bulk/label", { token: TOKEN_RW, body: { tasks: [TASK_A], labels: [{ id: LABEL_A }, { id: LABEL_B }] } }));
      rejected(await call("PUT", "/api/v1/tasks/bulk/status", { token: TOKEN_RW, body: { tasks: [TASK_A], status_id: STATUS_B } }));
      rejected(await call("PUT", "/api/v1/tasks/bulk/phase", { token: TOKEN_RW, body: { tasks: [TASK_A], phase_id: PHASE_B } }));
      rejected(await call("PUT", "/api/v1/tasks/bulk/phase", { token: TOKEN_RW, body: { tasks: [TASK_A], phase_id: "not-a-uuid" } }));
      rejected(await call("PUT", "/api/v1/tasks/bulk/status", { token: TOKEN_RW, body: { tasks: [TASK_A, TASK_A2], status_id: "not-a-uuid" } }));
    });

    it("never switches the user's active team while refusing", async () => {
      await call("PUT", `/api/v1/tasks/${TASK_B}`, { token: TOKEN_RW, body: taskBody({ project_id: PROJECT_B }) });
      await call("GET", `/api/v1/projects/${PROJECT_B}`, { token: TOKEN_RW });
      const sqls = mockedDb.query.mock.calls.map((c) => String(c[0]));
      expect(sqls.some((s) => s.includes("SET active_team"))).toBe(false);
      expect(deserializeInTeam).not.toHaveBeenCalled();
    });
  });

  describe("wiring in src/app.ts", () => {
    const appSource = fs.readFileSync(path.join(__dirname, "..", "app.ts"), "utf8");

    it("authenticates bearer tokens before the session, and exempts them from CSRF only after authentication", () => {
      const bearer = appSource.indexOf("app.use(mcpBearerAuth);");
      const sessionSkip = appSource.indexOf("app.use(skipForMcp(sessionMiddleware));");
      const csrfBypass = appSource.indexOf("if ((req as IWorkLenzRequest).mcpAuth) return next();");
      const csrfProtection = appSource.indexOf("csrfSynchronisedProtection(req, res");
      expect(bearer).toBeGreaterThan(-1);
      expect(sessionSkip).toBeGreaterThan(bearer);
      expect(csrfBypass).toBeGreaterThan(sessionSkip);
      expect(csrfProtection).toBeGreaterThan(csrfBypass);
    });
  });
});
