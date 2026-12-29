import { McpScope } from "./types";

interface IMcpRoute {
  method: string;
  pattern: RegExp;
  scope: McpScope;
  /** Data of the user across all their workspaces; refused to on-behalf service tokens. */
  personal?: boolean;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const uuidPath = (prefix: string, suffix = "") => new RegExp(`^${prefix}${UUID}${suffix}$`);

// A bearer token (OAuth `wlz_at_`, service token `wlz_st_`) can reach only these routes. Anything
// else is refused before routing with 403 `route_not_allowed`. The list is deny-by-default and must
// never become a wildcard: token management (`/webhooks/tokens*`, `/mcp/*` except the transport),
// auth/profile/password, billing and plans, team/organization admin and invitations, client-portal
// admin, the admin panel and `/csrf-token` stay session-only, so a read-only token can never mint
// a write token and cookie-less access to account/billing routes never exists.
// Scope rule: `read` for GET, `write` for POST/PUT/PATCH/DELETE (the `/mcp` transport is the only
// exception). `src/tests/mcp-route-allowlist.spec.ts` enforces this for every entry.
export const MCP_ROUTES: IMcpRoute[] = [
  // MCP transport
  { method: "POST",   pattern: /^\/mcp$/, scope: "read" },
  { method: "GET",    pattern: /^\/mcp$/, scope: "read" },
  { method: "DELETE", pattern: /^\/mcp$/, scope: "read" },

  // list_projects / create_project
  { method: "GET",  pattern: /^\/api\/v1\/projects$/,         scope: "read" },
  { method: "POST", pattern: /^\/api\/v1\/projects$/,         scope: "write" },
  { method: "GET",  pattern: /^\/api\/v1\/project-statuses$/, scope: "read" },
  { method: "GET",  pattern: /^\/api\/v1\/clients$/,          scope: "read" },

  // get_project / update_project
  { method: "GET",    pattern: uuidPath("/api/v1/projects/"),             scope: "read" },
  { method: "PUT",    pattern: uuidPath("/api/v1/projects/"),             scope: "write" },
  { method: "GET",    pattern: uuidPath("/api/v1/projects/overview/"),    scope: "read" },
  { method: "GET",    pattern: uuidPath("/api/v1/projects/members/"),     scope: "read" },

  // list_project_members / manage project & team members
  { method: "GET",    pattern: uuidPath("/api/v1/project-members/"),      scope: "read" },
  { method: "POST",   pattern: /^\/api\/v1\/project-members$/,            scope: "write" },
  { method: "DELETE", pattern: uuidPath("/api/v1/project-members/"),      scope: "write" },
  { method: "GET",    pattern: /^\/api\/v1\/team-members$/,               scope: "read" },
  { method: "GET",    pattern: /^\/api\/v1\/team-members\/list$/,         scope: "read" },
  { method: "GET",    pattern: /^\/api\/v1\/team-members\/all$/,          scope: "read" },
  { method: "GET",    pattern: uuidPath("/api/v1/team-members/project/"), scope: "read" },

  // list_project_tasks / get_my_tasks / search_tasks / list_subtasks
  { method: "GET", pattern: uuidPath("/api/v1/tasks/list/v2/"),        scope: "read" },
  { method: "GET", pattern: uuidPath("/api/v1/tasks/list/v3/"),        scope: "read" },
  { method: "GET", pattern: uuidPath("/api/v1/tasks/project/"),        scope: "read" },
  { method: "GET", pattern: uuidPath("/api/v1/tasks/kanban/"),         scope: "read" },
  { method: "GET", pattern: uuidPath("/api/v1/tasks/assignees/"),      scope: "read" },
  { method: "GET", pattern: /^\/api\/v1\/tasks\/search$/,             scope: "read" },
  { method: "GET", pattern: /^\/api\/v1\/home\/tasks$/,                scope: "read" },
  { method: "GET", pattern: /^\/api\/v1\/tasks\/quick-search$/,        scope: "read" },
  { method: "GET", pattern: uuidPath("/api/v1/sub-tasks/"),            scope: "read" },
  { method: "GET", pattern: uuidPath("/api/v1/sub-tasks/names/"),      scope: "read" },

  // get_task / comments
  { method: "GET",    pattern: /^\/api\/v1\/tasks\/info$/,                                  scope: "read" },
  { method: "GET",    pattern: uuidPath("/api/v1/task-comments/"),                          scope: "read" },
  { method: "GET",    pattern: uuidPath("/api/v1/task-comments/resolve/"),                  scope: "read" },
  { method: "PUT",    pattern: uuidPath("/api/v1/task-comments/reaction/"),                 scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/task-comments/"),                          scope: "write" },
  { method: "DELETE", pattern: new RegExp(`^/api/v1/task-comments/${UUID}/${UUID}$`),       scope: "write" },
  { method: "POST",   pattern: /^\/api\/v1\/task-comments\/attachment$/,                    scope: "write" },
  { method: "PATCH",  pattern: uuidPath("/api/v1/task-comments/", "/(?:assign|resolve|reopen)"), scope: "write" },
  { method: "GET",    pattern: /^\/api\/v1\/task-comments\/download$/,                      scope: "read" },
  { method: "DELETE", pattern: new RegExp(`^/api/v1/task-comments/attachment/${UUID}/${UUID}$`), scope: "write" },

  // attachments
  { method: "GET",    pattern: uuidPath("/api/v1/attachments/tasks/"),   scope: "read" },
  { method: "GET",    pattern: uuidPath("/api/v1/attachments/project/"), scope: "read" },
  { method: "GET",    pattern: /^\/api\/v1\/attachments\/download$/,     scope: "read" },
  { method: "POST",   pattern: /^\/api\/v1\/attachments\/tasks$/,        scope: "write" },
  { method: "POST",   pattern: /^\/api\/v1\/attachments\/tasks\/presign$/, scope: "write" },
  { method: "POST",   pattern: /^\/api\/v1\/attachments\/tasks\/confirm$/, scope: "write" },
  { method: "DELETE", pattern: uuidPath("/api/v1/attachments/tasks/"),   scope: "write" },

  // task dependencies
  { method: "GET",    pattern: uuidPath("/api/v1/task-dependencies/"),   scope: "read" },
  { method: "POST",   pattern: /^\/api\/v1\/task-dependencies$/,         scope: "write" },
  { method: "DELETE", pattern: uuidPath("/api/v1/task-dependencies/"),   scope: "write" },
  { method: "GET",    pattern: /^\/api\/v1\/tasks\/dependency-status$/,  scope: "read" },

  // labels
  { method: "GET",    pattern: /^\/api\/v1\/labels$/,                    scope: "read" },
  { method: "GET",    pattern: uuidPath("/api/v1/labels/tasks/"),         scope: "read" },
  { method: "GET",    pattern: uuidPath("/api/v1/labels/project/"),       scope: "read" },
  { method: "POST",   pattern: /^\/api\/v1\/labels$/,                    scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/labels/tasks/"),         scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/labels/team/"),          scope: "write" },
  { method: "DELETE", pattern: uuidPath("/api/v1/labels/team/"),          scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/tasks/labels/"),         scope: "write" },

  // webhooks management
  { method: "GET",    pattern: /^\/api\/v1\/webhooks$/,                  scope: "read" },
  { method: "POST",   pattern: /^\/api\/v1\/webhooks$/,                  scope: "write" },
  { method: "GET",    pattern: /^\/api\/v1\/webhooks\/events$/,          scope: "read" },
  { method: "GET",    pattern: uuidPath("/api/v1/webhooks/"),            scope: "read" },
  { method: "PUT",    pattern: uuidPath("/api/v1/webhooks/"),            scope: "write" },
  { method: "PATCH",  pattern: uuidPath("/api/v1/webhooks/"),            scope: "write" },
  { method: "DELETE", pattern: uuidPath("/api/v1/webhooks/"),            scope: "write" },
  { method: "POST",   pattern: uuidPath("/api/v1/webhooks/", "/rotate-secret"), scope: "write" },
  { method: "POST",   pattern: uuidPath("/api/v1/webhooks/", "/ping"),          scope: "write" },
  { method: "GET",    pattern: uuidPath("/api/v1/webhooks/", "/deliveries"),    scope: "read" },

  // list_phases (also sprints) / create_phase / update_phase / delete_phase / manage_sprint
  { method: "GET",    pattern: /^\/api\/v1\/task-phases$/,                       scope: "read" },
  { method: "POST",   pattern: /^\/api\/v1\/task-phases$/,                       scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/task-phases/"),                 scope: "write" },
  { method: "DELETE", pattern: uuidPath("/api/v1/task-phases/"),                 scope: "write" },
  { method: "POST",   pattern: uuidPath("/api/v1/task-phases/", "/start"),       scope: "write" },
  { method: "POST",   pattern: uuidPath("/api/v1/task-phases/", "/complete"),    scope: "write" },

  // get_my_time / list_time_logs
  { method: "GET", pattern: /^\/api\/v1\/task-time-log\/my-summary$/,          scope: "read" },
  { method: "GET", pattern: /^\/api\/v1\/task-time-log\/my-time-log-entries$/, scope: "read" },
  { method: "GET", pattern: uuidPath("/api/v1/task-time-log/task/"),           scope: "read" },

  // get_project_budget
  { method: "GET", pattern: uuidPath("/api/v1/project-finance/project/", "/tasks"), scope: "read" },

  // get_my_notifications
  { method: "GET", pattern: /^\/api\/v1\/notifications$/,              scope: "read" },

  // get_my_todos / manage_todo
  { method: "GET",  pattern: /^\/api\/v1\/todo-list$/,                 scope: "read",  personal: true },
  { method: "POST", pattern: /^\/api\/v1\/todo-list$/,                 scope: "write", personal: true },
  { method: "PUT",  pattern: uuidPath("/api/v1/todo-list/status/"),    scope: "write", personal: true },

  // update_task_status / update_task — needs statuses & priorities lists for name→id resolution
  { method: "GET", pattern: /^\/api\/v1\/statuses$/,                   scope: "read" },
  { method: "GET", pattern: /^\/api\/v1\/statuses\/categories$/,        scope: "read" },
  { method: "GET", pattern: /^\/api\/v1\/task-priorities$/,            scope: "read" },
  { method: "PUT", pattern: new RegExp(`^/api/v1/tasks/status/${UUID}/${UUID}$`), scope: "write" },
  { method: "PUT", pattern: uuidPath("/api/v1/tasks/"),                scope: "write" },
  { method: "PUT", pattern: uuidPath("/api/v1/tasks/", "/group"),      scope: "write" },
  { method: "PUT", pattern: uuidPath("/api/v1/tasks/duration/"),       scope: "write" },

  // bulk task updates (status, assignees, labels, priority, phase, dates, archive, delete)
  { method: "PUT", pattern: /^\/api\/v1\/tasks\/bulk\/(status|members|assign-me|label|priority|phase|due-date|start-date|delete|archive)$/, scope: "write" },

  // project status CRUD (project-scoped; authorised by the "statuses" project permission)
  { method: "POST",   pattern: /^\/api\/v1\/statuses$/,                   scope: "write" },
  { method: "PUT",    pattern: /^\/api\/v1\/statuses\/order$/,             scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/statuses/color/"),        scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/statuses/name/"),         scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/statuses/category/"),     scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/statuses/"),              scope: "write" },
  { method: "DELETE", pattern: uuidPath("/api/v1/statuses/"),              scope: "write" },

  // create_task / quick_task / delete_task
  { method: "POST",   pattern: /^\/api\/v1\/tasks$/,                     scope: "write" },
  { method: "POST",   pattern: /^\/api\/v1\/tasks\/quick-task$/,         scope: "write" },
  { method: "DELETE", pattern: uuidPath("/api/v1/tasks/"),               scope: "write" },

  // sub-task conversion
  { method: "POST",   pattern: /^\/api\/v1\/tasks\/convert-to-subtask$/,   scope: "write" },
  { method: "POST",   pattern: /^\/api\/v1\/tasks\/move-subtask$/,         scope: "write" },

  // log_time
  { method: "POST", pattern: /^\/api\/v1\/task-time-log$/,             scope: "write" },

  // add_comment
  { method: "POST", pattern: /^\/api\/v1\/task-comments$/,             scope: "write" },

  // custom fields: token holders read column definitions and write a task's value.
  // Creating, editing and deleting column definitions stays session-only.
  { method: "GET",  pattern: /^\/api\/v1\/custom-columns$/,                            scope: "read" },
  { method: "GET",  pattern: uuidPath("/api/v1/custom-columns/"),                      scope: "read" },
  { method: "GET",  pattern: uuidPath("/api/v1/custom-columns/project/", "/columns"),  scope: "read" },
  { method: "PUT",  pattern: uuidPath("/api/v1/tasks/", "/custom-column"),             scope: "write" },

  // task checklists
  { method: "GET",    pattern: uuidPath("/api/v1/task-checklists/"),                         scope: "read" },
  { method: "POST",   pattern: /^\/api\/v1\/task-checklists$/,                               scope: "write" },
  { method: "PUT",    pattern: /^\/api\/v1\/task-checklists\/reorder$/,                      scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/task-checklists/"),                         scope: "write" },
  { method: "PATCH",  pattern: uuidPath("/api/v1/task-checklists/"),                         scope: "write" },
  { method: "DELETE", pattern: uuidPath("/api/v1/task-checklists/"),                         scope: "write" },
  { method: "POST",   pattern: uuidPath("/api/v1/task-checklists/", "/items"),               scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/task-checklists/", "/items/reorder"),       scope: "write" },
  { method: "PUT",    pattern: uuidPath("/api/v1/task-checklists/items/"),                   scope: "write" },
  { method: "PATCH",  pattern: uuidPath("/api/v1/task-checklists/items/"),                   scope: "write" },
  { method: "DELETE", pattern: uuidPath("/api/v1/task-checklists/items/"),                   scope: "write" },
];

export const findMcpRoute = (method: string, url: string): IMcpRoute | null => {
  const path = url.split("?")[0].replace(/\/+$/, "");
  return MCP_ROUTES.find((route) => route.method === method.toUpperCase() && route.pattern.test(path)) ?? null;
};
