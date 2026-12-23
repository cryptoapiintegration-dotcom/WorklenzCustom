interface TaskSearchScopeFilter {
  clause: string;
  params: unknown[];
}

/**
 * Keep every search alternative inside the project and assignee access restrictions.
 *
 * `updatedAfter` (already validated and normalized by `parseUpdatedAfter`) turns the search into a
 * reconciliation read: only tasks with `updated_at >= updatedAfter`, ordered by `(updated_at, id)`
 * ascending, and `updated_at` is returned so the client can advance its cursor.
 */
export const buildTaskSearchQuery = (
  searchString: string,
  projectId: string,
  taskId: string,
  scopeFilter: TaskSearchScopeFilter,
  updatedAfter?: string
) => {
  const params: unknown[] = [`%${(searchString || "").trim()}%`, projectId, taskId, ...scopeFilter.params];
  let updatedAfterClause = "";
  if (updatedAfter) {
    params.push(updatedAfter);
    updatedAfterClause = `AND t.updated_at >= $${params.length}::timestamptz`;
  }

  return {
    query: `SELECT t.id AS value,
       t.name AS label,
       CONCAT(p.key, '-', t.task_no) AS task_key${updatedAfter ? ",\n       t.updated_at" : ""}
      FROM tasks t
      JOIN projects p ON p.id = t.project_id
      WHERE (t.name ILIKE $1
        OR CONCAT(p.key, '-', t.task_no) ILIKE $1
        OR t.task_no::text ILIKE $1
        OR t.id::text ILIKE $1)
        AND t.project_id = $2 AND t.id != $3
        ${scopeFilter.clause ? `AND ${scopeFilter.clause}` : ""}
        ${updatedAfterClause}${updatedAfter ? "\n      ORDER BY t.updated_at ASC, t.id ASC" : ""}
      LIMIT 15;`,
    params,
  };
};
