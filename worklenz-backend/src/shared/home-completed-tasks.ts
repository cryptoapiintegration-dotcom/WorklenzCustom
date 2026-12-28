// DB-free SQL builders for the "Assigned by me" -> "Recently completed" list on Home and My Tasks.
import { buildMultiProjectAssigneeScopeClause } from "./assignee-task-scope";
import { escapeLikePatterns, toUuidArray } from "./home-task-query-builder";

export const COMPLETED_WINDOW_DAYS = 14;
export const COMPLETED_MAX_PAGE_SIZE = 100;

export interface CompletedTasksViewer {
  teamId: string;
  userId: string;
  // Owners and admins see every project of the team.
  canSeeAllProjects: boolean;
  isAssigneeScopeExempt: boolean;
}

export interface CompletedTasksFilters {
  search?: unknown;
  projects?: unknown;
  assignees?: unknown;
}

export interface SqlFragment {
  where: string;
  params: unknown[];
}

// Positional params: $1 team, $2 user, $3 canSeeAllProjects, filters from $4 onward.
export function buildCompletedAssignedByMeWhere(
  viewer: CompletedTasksViewer,
  filters: CompletedTasksFilters = {}
): SqlFragment {
  const params: unknown[] = [viewer.teamId, viewer.userId, viewer.canSeeAllProjects];
  const clauses = [
    `p.team_id = $1`,
    `t.archived IS FALSE`,
    `t.completed_at >= NOW() - INTERVAL '${COMPLETED_WINDOW_DAYS} days'`,
    `is_completed(t.status_id, t.project_id)`,
    `t.id IN (SELECT ta.task_id
              FROM tasks_assignees ta
              WHERE ta.assigned_by = $2
                AND ta.team_member_id <> (SELECT id FROM team_members WHERE user_id = $2 AND team_id = $1))`,
    `NOT EXISTS (SELECT 1 FROM archived_projects ap WHERE ap.project_id = p.id AND ap.user_id = $2)`,
    `($3::BOOLEAN OR is_member_of_project(p.id, $2, $1))`,
  ];

  const projectIds = toUuidArray(filters.projects);
  if (projectIds.length) {
    params.push(projectIds);
    clauses.push(`t.project_id = ANY($${params.length}::UUID[])`);
  }

  const assigneeIds = toUuidArray(filters.assignees);
  if (assigneeIds.length) {
    params.push(assigneeIds);
    clauses.push(
      `EXISTS (SELECT 1 FROM tasks_assignees fa WHERE fa.task_id = t.id AND fa.team_member_id = ANY($${params.length}::UUID[]))`
    );
  }

  const search = typeof filters.search === "string" ? filters.search.trim() : "";
  if (search) {
    const patterns = escapeLikePatterns(search).map(pattern => `%${pattern}%`);
    const first = params.length + 1;
    params.push(...patterns);
    const nameMatches = patterns.map((_, index) => `t.name ILIKE $${first + index} ESCAPE '\\'`);
    clauses.push(`(${nameMatches.join(" OR ")} OR (p.key || '-' || t.task_no::TEXT) ILIKE $${first} ESCAPE '\\')`);
  }

  const scope = buildMultiProjectAssigneeScopeClause("t.id", 2, viewer.isAssigneeScopeExempt);
  return { where: `${clauses.join("\n        AND ")}\n        ${scope}`, params };
}

// Activity log values are TEXT, so the status id is compared only when it looks like a UUID.
const isDoneStatusValue = (column: string): string => `EXISTS (
          SELECT 1
          FROM task_statuses s
                   JOIN sys_task_status_categories c ON c.id = s.category_id
          WHERE c.is_done IS TRUE
            AND s.id = CASE WHEN ${column} ~ '^[0-9a-fA-F-]{36}$' THEN ${column}::UUID END)`;

// The page is cut in a CTE so the per-row lookups run only for the returned tasks.
export function buildCompletedTasksQuery(
  viewer: CompletedTasksViewer,
  filters: CompletedTasksFilters,
  limit: number,
  offset: number
): { text: string; params: unknown[] } {
  const { where, params } = buildCompletedAssignedByMeWhere(viewer, filters);
  const text = `
    WITH page AS (
      SELECT t.id,
             t.name,
             CONCAT(p.key, '-', t.task_no) AS task_key,
             t.project_id,
             p.name AS project_name,
             p.color_code AS project_color,
             t.completed_at
      FROM tasks t
             JOIN projects p ON p.id = t.project_id
      WHERE ${where}
      ORDER BY t.completed_at DESC, t.id
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    )
    SELECT page.*,
           get_task_assignees(page.id) AS assignees,
           CASE
             WHEN completion.user_id IS NULL THEN NULL
             ELSE JSON_BUILD_OBJECT(
               'team_member_id', tm.id,
               'name', u.name,
               'avatar_url', u.avatar_url)
           END AS completed_by
    FROM page
           LEFT JOIN LATERAL (
             SELECT tal.user_id
             FROM task_activity_logs tal
             WHERE tal.task_id = page.id
               AND tal.attribute_type = 'status'
               AND tal.created_at >= page.completed_at - INTERVAL '1 minute'
               AND ${isDoneStatusValue("tal.new_value")}
               AND NOT ${isDoneStatusValue("tal.old_value")}
             ORDER BY tal.created_at DESC
             LIMIT 1
           ) completion ON TRUE
           LEFT JOIN users u ON u.id = completion.user_id
           LEFT JOIN team_members tm ON tm.user_id = completion.user_id AND tm.team_id = $1
    ORDER BY page.completed_at DESC, page.id`;
  return { text, params: [...params, limit, offset] };
}

export function buildCompletedTasksCountQuery(
  viewer: CompletedTasksViewer,
  filters: CompletedTasksFilters
): { text: string; params: unknown[] } {
  const { where, params } = buildCompletedAssignedByMeWhere(viewer, filters);
  const text = `
    SELECT COUNT(*)::INT AS total
    FROM tasks t
           JOIN projects p ON p.id = t.project_id
    WHERE ${where}`;
  return { text, params };
}

// Options ignore the current filters so picking one never shrinks the other list.
export function buildCompletedFilterOptionsQueries(
  viewer: CompletedTasksViewer,
  limit: number
): { projects: string; assignees: string; params: unknown[] } {
  const { where, params } = buildCompletedAssignedByMeWhere(viewer);
  const projects = `
    SELECT DISTINCT p.id AS project_id, p.name AS project_name
    FROM tasks t
           JOIN projects p ON p.id = t.project_id
    WHERE ${where}
    ORDER BY p.name
    LIMIT ${limit}`;
  const assignees = `
    SELECT DISTINCT tmi.team_member_id, tmi.name
    FROM tasks t
           JOIN projects p ON p.id = t.project_id
           JOIN tasks_assignees ta ON ta.task_id = t.id
           JOIN team_member_info_view tmi ON tmi.team_member_id = ta.team_member_id
    WHERE ${where}
    ORDER BY tmi.name
    LIMIT ${limit}`;
  return { projects, assignees, params };
}
