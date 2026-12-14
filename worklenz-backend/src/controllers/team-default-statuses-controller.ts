import { PoolClient } from "pg";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

import db from "../config/db";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_COLOR_PATTERN = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const HEX_COLOR_8_PATTERN = /^#[0-9a-fA-F]{8}$/;
const MAX_STATUS_NAME_LENGTH = 50;
const MIN_CATEGORY_ERROR = "At least one status should exist under each category.";

export const SYSTEM_DEFAULT_STATUSES = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Backlog",
    categoryFlag: "todo" as const,
    color_code: "#64748b",
    sort_order: 0,
    is_closed: false,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    name: "To Do",
    categoryFlag: "todo" as const,
    color_code: "#3b82f6",
    sort_order: 1,
    is_closed: false,
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    name: "In Progress",
    categoryFlag: "doing" as const,
    color_code: "#0ea5e9",
    sort_order: 2,
    is_closed: false,
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    name: "In Review",
    categoryFlag: "doing" as const,
    color_code: "#8b5cf6",
    sort_order: 3,
    is_closed: false,
  },
  {
    id: "00000000-0000-4000-8000-000000000005",
    name: "QA",
    categoryFlag: "doing" as const,
    color_code: "#f59e0b",
    sort_order: 4,
    is_closed: false,
  },
  {
    id: "00000000-0000-4000-8000-000000000006",
    name: "Blocked",
    categoryFlag: "doing" as const,
    color_code: "#ef4444",
    sort_order: 5,
    is_closed: false,
  },
  {
    id: "00000000-0000-4000-8000-000000000007",
    name: "Done",
    categoryFlag: "done" as const,
    color_code: "#10b981",
    sort_order: 6,
    is_closed: false,
  },
  {
    id: "00000000-0000-4000-8000-000000000008",
    name: "Closed",
    categoryFlag: "done" as const,
    color_code: "#059669",
    sort_order: 7,
    is_closed: true,
  },
  {
    id: "00000000-0000-4000-8000-000000000009",
    name: "Cancelled",
    categoryFlag: "cancelled" as const,
    color_code: "#6b7280",
    sort_order: 8,
    is_closed: false,
  },
] as const;

const SYSTEM_DEFAULT_ID_BY_NAME = new Map<string, string>(
  SYSTEM_DEFAULT_STATUSES.map(status => [status.name.toLowerCase(), status.id])
);

export function normalizeStatusColorCode(input: unknown): { valid: boolean; value: string | null } {
  if (input === null || input === undefined || input === "") {
    return { valid: true, value: null };
  }
  if (typeof input !== "string") {
    return { valid: false, value: null };
  }
  let raw = input.trim();
  if (!raw) {
    return { valid: true, value: null };
  }
  if (HEX_COLOR_8_PATTERN.test(raw)) {
    raw = raw.substring(0, 7);
  }
  if (!HEX_COLOR_PATTERN.test(raw)) {
    return { valid: false, value: null };
  }
  if (raw.length === 4) {
    const r = raw[1];
    const g = raw[2];
    const b = raw[3];
    raw = `#${r}${r}${g}${g}${b}${b}`;
  }
  return { valid: true, value: raw.toLowerCase() };
}

export function validateStatusName(input: unknown): { valid: boolean; value: string; error?: string } {
  if (typeof input !== "string") {
    return { valid: false, value: "", error: "Status name is required." };
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return { valid: false, value: "", error: "Status name is required." };
  }
  if (trimmed.length > MAX_STATUS_NAME_LENGTH) {
    return {
      valid: false,
      value: trimmed,
      error: `Status name must be ${MAX_STATUS_NAME_LENGTH} characters or less.`,
    };
  }
  return { valid: true, value: trimmed };
}

export default class TeamDefaultStatusesController extends WorklenzControllerBase {
  private static async withTeamLock<T>(
    teamId: string,
    fn: (client: PoolClient) => Promise<T>,
    shouldCommit: (result: T) => boolean = () => true
  ): Promise<T> {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('team_default_task_statuses:' || $1))",
        [teamId]
      );
      const result = await fn(client);
      if (shouldCommit(result)) {
        await client.query("COMMIT");
      } else {
        await client.query("ROLLBACK");
      }
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the original error if ROLLBACK fails.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private static async ensureTeamDefaultStatusesInTx(
    client: PoolClient,
    teamId: string
  ): Promise<Map<string, string>> {
    const countRes = await client.query(
      "SELECT COUNT(*)::int AS count FROM team_default_task_statuses WHERE team_id = $1::uuid",
      [teamId]
    );
    const idBySyntheticId = new Map<string, string>();
    if ((countRes.rows[0]?.count ?? 0) === 0) {
      const inserted = await client.query(
        `
        INSERT INTO team_default_task_statuses (team_id, name, category_id, sort_order, color_code, is_closed)
        VALUES
          ($1::uuid, 'Backlog', (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 0, '#64748b', FALSE),
          ($1::uuid, 'To Do', (SELECT id FROM sys_task_status_categories WHERE is_todo IS TRUE LIMIT 1), 1, '#3b82f6', FALSE),
          ($1::uuid, 'In Progress', (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 2, '#0ea5e9', FALSE),
          ($1::uuid, 'In Review', (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 3, '#8b5cf6', FALSE),
          ($1::uuid, 'QA', (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 4, '#f59e0b', FALSE),
          ($1::uuid, 'Blocked', (SELECT id FROM sys_task_status_categories WHERE is_doing IS TRUE LIMIT 1), 5, '#ef4444', FALSE),
          ($1::uuid, 'Done', (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1), 6, '#10b981', FALSE),
          ($1::uuid, 'Closed', (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE LIMIT 1), 7, '#059669', TRUE),
          ($1::uuid, 'Cancelled', (SELECT id FROM sys_task_status_categories WHERE is_cancelled IS TRUE LIMIT 1), 8, '#6b7280', FALSE)
        ON CONFLICT DO NOTHING
        RETURNING id, name
        `,
        [teamId]
      );
      for (const row of inserted.rows ?? []) {
        const syntheticId = row.name ? SYSTEM_DEFAULT_ID_BY_NAME.get(String(row.name).toLowerCase()) : undefined;
        if (syntheticId && row.id) {
          idBySyntheticId.set(syntheticId, row.id);
        }
      }
    }
    return idBySyntheticId;
  }

  private static async fetchTeamDefaultStatuses(teamId: string) {
    const q = `
      SELECT tds.id,
             tds.name,
             COALESCE(tds.color_code, stsc.color_code) AS color_code,
             stsc.color_code AS category_color_code,
             COALESCE(tds.color_code, stsc.color_code_dark, stsc.color_code) AS color_code_dark,
             tds.color_code AS custom_color_code,
             stsc.name AS category_name,
             tds.category_id,
             stsc.description,
             stsc.is_done,
             stsc.is_doing,
             stsc.is_todo,
             stsc.is_cancelled,
             tds.is_closed,
             tds.sort_order,
             FALSE AS is_default
      FROM team_default_task_statuses tds
             INNER JOIN sys_task_status_categories stsc ON tds.category_id = stsc.id
      WHERE tds.team_id = $1::uuid
      ORDER BY stsc.index, tds.sort_order, tds.created_at, tds.id;
    `;
    const result = await db.query(q, [teamId]);
    return result.rows;
  }

  private static async fetchSystemDefaultStatuses() {
    const valuesSql = SYSTEM_DEFAULT_STATUSES.map(
      status =>
        `('${status.id}'::uuid, '${status.name}', '${status.categoryFlag}', '${status.color_code}', ${status.sort_order}, ${status.is_closed})`
    ).join(",\n          ");

    const q = `
      WITH defaults (id, name, category_flag, color_code, sort_order, is_closed) AS (
        VALUES
          ${valuesSql}
      )
      SELECT d.id,
             d.name,
             d.color_code,
             stsc.color_code AS category_color_code,
             d.color_code AS color_code_dark,
             d.color_code AS custom_color_code,
             stsc.name AS category_name,
             stsc.id AS category_id,
             stsc.description,
             stsc.is_done,
             stsc.is_doing,
             stsc.is_todo,
             stsc.is_cancelled,
             d.is_closed,
             d.sort_order,
             TRUE AS is_default
      FROM defaults d
             INNER JOIN sys_task_status_categories stsc
               ON (d.category_flag = 'todo' AND stsc.is_todo IS TRUE)
               OR (d.category_flag = 'doing' AND stsc.is_doing IS TRUE)
               OR (d.category_flag = 'done' AND stsc.is_done IS TRUE)
               OR (d.category_flag = 'cancelled' AND stsc.is_cancelled IS TRUE)
      ORDER BY d.sort_order;
    `;
    const result = await db.query(q);
    return result.rows;
  }

  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(400).send(new ServerResponse(false, null, "Workspace not found."));
    }

    const rows = await TeamDefaultStatusesController.fetchTeamDefaultStatuses(teamId);
    if (rows.length === 0) {
      const defaults = await TeamDefaultStatusesController.fetchSystemDefaultStatuses();
      return res.status(200).send(new ServerResponse(true, defaults));
    }
    return res.status(200).send(new ServerResponse(true, rows));
  }

  @HandleExceptions()
  public static async create(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(400).send(new ServerResponse(false, null, "Workspace not found."));
    }

    const nameCheck = validateStatusName(req.body?.name);
    if (!nameCheck.valid) {
      return res.status(200).send(new ServerResponse(false, null, nameCheck.error));
    }

    const categoryId = req.body?.category_id;
    if (typeof categoryId !== "string" || !UUID_PATTERN.test(categoryId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid category ID."));
    }

    const colorCheck = normalizeStatusColorCode(req.body?.color_code);
    if (!colorCheck.valid) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid hex color code."));
    }

    const categoryExists = await db.query(
      "SELECT id FROM sys_task_status_categories WHERE id = $1::uuid LIMIT 1",
      [categoryId]
    );
    if (categoryExists.rows.length === 0) {
      return res.status(400).send(new ServerResponse(false, null, "Status category not found."));
    }

    const outcome = await TeamDefaultStatusesController.withTeamLock(teamId, async client => {
      await TeamDefaultStatusesController.ensureTeamDefaultStatusesInTx(client, teamId);

      const dupCheck = await client.query(
        "SELECT id FROM team_default_task_statuses WHERE team_id = $1::uuid AND LOWER(TRIM(name)) = LOWER($2) LIMIT 1",
        [teamId, nameCheck.value]
      );
      if (dupCheck.rows.length > 0) {
        return { duplicate: true as const };
      }

      const insertResult = await client.query(
        `
        WITH inserted AS (
          INSERT INTO team_default_task_statuses (team_id, name, category_id, sort_order, color_code, is_closed)
          VALUES (
            $1::uuid,
            $2,
            $3::uuid,
            COALESCE((SELECT MAX(sort_order) + 1 FROM team_default_task_statuses WHERE team_id = $1::uuid), 0),
            $4,
            CASE
              WHEN $5::boolean IS TRUE AND EXISTS (
                SELECT 1 FROM sys_task_status_categories WHERE id = $3::uuid AND is_done IS TRUE
              ) THEN TRUE
              ELSE FALSE
            END
          )
          RETURNING *
        )
        SELECT i.id,
               i.name,
               COALESCE(i.color_code, stsc.color_code) AS color_code,
               stsc.color_code AS category_color_code,
               COALESCE(i.color_code, stsc.color_code_dark, stsc.color_code) AS color_code_dark,
               i.color_code AS custom_color_code,
               stsc.name AS category_name,
               i.category_id,
               stsc.description,
               stsc.is_done,
               stsc.is_doing,
               stsc.is_todo,
               stsc.is_cancelled,
               i.is_closed,
               i.sort_order,
               FALSE AS is_default
        FROM inserted i
               INNER JOIN sys_task_status_categories stsc ON i.category_id = stsc.id;
        `,
        [teamId, nameCheck.value, categoryId, colorCheck.value, Boolean(req.body?.is_closed)]
      );

      return { duplicate: false as const, row: insertResult.rows[0] };
    }, outcome => !outcome.duplicate);

    if (outcome.duplicate) {
      return res
        .status(200)
        .send(new ServerResponse(false, null, "A status with this name already exists."));
    }

    return res.status(200).send(new ServerResponse(true, outcome.row));
  }

  @HandleExceptions()
  public static async updateName(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    const statusId = req.params.id;
    if (!teamId || !UUID_PATTERN.test(statusId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request."));
    }

    const nameCheck = validateStatusName(req.body?.name);
    if (!nameCheck.valid) {
      return res.status(200).send(new ServerResponse(false, null, nameCheck.error));
    }

    const outcome = await TeamDefaultStatusesController.withTeamLock(teamId, async client => {
      const idByCategory = await TeamDefaultStatusesController.ensureTeamDefaultStatusesInTx(client, teamId);
      const targetStatusId = idByCategory.get(statusId.toLowerCase()) ?? statusId;

      const dupCheck = await client.query(
        `SELECT id FROM team_default_task_statuses
         WHERE team_id = $1::uuid AND LOWER(TRIM(name)) = LOWER($2) AND id <> $3::uuid
         LIMIT 1`,
        [teamId, nameCheck.value, targetStatusId]
      );
      if (dupCheck.rows.length > 0) {
        return { status: "duplicate" as const };
      }

      const result = await client.query(
        `
        WITH updated AS (
          UPDATE team_default_task_statuses
          SET name = $3,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = $1::uuid
            AND team_id = $2::uuid
          RETURNING *
        )
        SELECT u.id,
               u.name,
               u.category_id,
               COALESCE(u.color_code, c.color_code) AS color_code,
               COALESCE(u.color_code, c.color_code_dark, c.color_code) AS color_code_dark
        FROM updated u
               INNER JOIN sys_task_status_categories c ON c.id = u.category_id;
        `,
        [targetStatusId, teamId, nameCheck.value]
      );

      if (result.rows.length === 0) {
        return { status: "not_found" as const };
      }
      return { status: "ok" as const, row: result.rows[0] };
    }, outcome => outcome.status === "ok");

    if (outcome.status === "duplicate") {
      return res
        .status(200)
        .send(new ServerResponse(false, null, "A status with this name already exists."));
    }
    if (outcome.status === "not_found") {
      return res.status(404).send(new ServerResponse(false, null, "Status not found."));
    }

    return res.status(200).send(new ServerResponse(true, outcome.row));
  }

  @HandleExceptions()
  public static async updateColor(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    const statusId = req.params.id;
    if (!teamId || !UUID_PATTERN.test(statusId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request."));
    }

    const colorCheck = normalizeStatusColorCode(req.body?.color_code);
    if (!colorCheck.valid) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid hex color code."));
    }

    const row = await TeamDefaultStatusesController.withTeamLock(teamId, async client => {
      const idByCategory = await TeamDefaultStatusesController.ensureTeamDefaultStatusesInTx(client, teamId);
      const targetStatusId = idByCategory.get(statusId.toLowerCase()) ?? statusId;

      const result = await client.query(
        `
        WITH updated AS (
          UPDATE team_default_task_statuses
          SET color_code = $3,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = $1::uuid
            AND team_id = $2::uuid
          RETURNING *
        )
        SELECT u.id,
               u.name,
               u.category_id,
               COALESCE(u.color_code, c.color_code) AS color_code,
               COALESCE(u.color_code, c.color_code_dark, c.color_code) AS color_code_dark
        FROM updated u
               INNER JOIN sys_task_status_categories c ON c.id = u.category_id;
        `,
        [targetStatusId, teamId, colorCheck.value]
      );

      return result.rows[0] ?? null;
    }, row => row !== null);

    if (!row) {
      return res.status(404).send(new ServerResponse(false, null, "Status not found."));
    }

    return res.status(200).send(new ServerResponse(true, row));
  }

  @HandleExceptions()
  public static async updateCategory(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    const statusId = req.params.id;
    const categoryId = req.body?.category_id;

    if (!teamId || !UUID_PATTERN.test(statusId) || typeof categoryId !== "string" || !UUID_PATTERN.test(categoryId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request."));
    }

    const categoryExists = await db.query(
      "SELECT id FROM sys_task_status_categories WHERE id = $1::uuid LIMIT 1",
      [categoryId]
    );
    if (categoryExists.rows.length === 0) {
      return res.status(400).send(new ServerResponse(false, null, "Status category not found."));
    }

    const outcome = await TeamDefaultStatusesController.withTeamLock(teamId, async client => {
      const idByCategory = await TeamDefaultStatusesController.ensureTeamDefaultStatusesInTx(client, teamId);
      const targetStatusId = idByCategory.get(statusId.toLowerCase()) ?? statusId;

      const currentRes = await client.query(
        `SELECT tds.category_id, COALESCE(stsc.is_cancelled, FALSE) AS is_cancelled
         FROM team_default_task_statuses tds
         INNER JOIN sys_task_status_categories stsc ON stsc.id = tds.category_id
         WHERE tds.id = $1::uuid AND tds.team_id = $2::uuid
         LIMIT 1`,
        [targetStatusId, teamId]
      );
      if (currentRes.rows.length === 0) {
        return { status: "not_found" as const };
      }

      const currentCategoryId = currentRes.rows[0].category_id;
      const currentIsCancelled = Boolean(currentRes.rows[0].is_cancelled);
      if (currentCategoryId !== categoryId && !currentIsCancelled) {
        const countRes = await client.query(
          "SELECT COUNT(*)::int AS count FROM team_default_task_statuses WHERE team_id = $1::uuid AND category_id = $2::uuid",
          [teamId, currentCategoryId]
        );
        if ((countRes.rows[0]?.count ?? 0) < 2) {
          return { status: "min_category" as const };
        }
      }

      const isClosedArg = typeof req.body?.is_closed === "boolean" ? req.body.is_closed : null;
      const result = await client.query(
        `
        WITH updated AS (
          UPDATE team_default_task_statuses
          SET category_id = $3::uuid,
              is_closed = CASE
                            WHEN $4::boolean IS TRUE AND EXISTS (
                              SELECT 1 FROM sys_task_status_categories WHERE id = $3::uuid AND is_done IS TRUE
                            ) THEN TRUE
                            WHEN $4::boolean IS FALSE THEN FALSE
                            WHEN EXISTS (
                              SELECT 1 FROM sys_task_status_categories WHERE id = $3::uuid AND is_done IS TRUE
                            ) THEN team_default_task_statuses.is_closed
                            ELSE FALSE
                          END,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = $1::uuid
            AND team_id = $2::uuid
          RETURNING *
        )
        SELECT u.id,
               u.name,
               u.category_id,
               u.is_closed,
               c.is_cancelled,
               COALESCE(u.color_code, c.color_code) AS color_code,
               COALESCE(u.color_code, c.color_code_dark, c.color_code) AS color_code_dark
        FROM updated u
               INNER JOIN sys_task_status_categories c ON c.id = u.category_id;
        `,
        [targetStatusId, teamId, categoryId, isClosedArg]
      );

      return { status: "ok" as const, row: result.rows[0] };
    }, outcome => outcome.status === "ok");

    if (outcome.status === "not_found") {
      return res.status(404).send(new ServerResponse(false, null, "Status not found."));
    }
    if (outcome.status === "min_category") {
      return res
        .status(200)
        .send(new ServerResponse(false, null, MIN_CATEGORY_ERROR).withTitle("Status category update failed!"));
    }

    return res.status(200).send(new ServerResponse(true, outcome.row));
  }

  @HandleExceptions()
  public static async updateOrder(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    const statusOrder: unknown = req.body?.status_order;

    if (
      !teamId ||
      !Array.isArray(statusOrder) ||
      statusOrder.length === 0 ||
      statusOrder.some(id => typeof id !== "string" || !UUID_PATTERN.test(id))
    ) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid status order."));
    }

    const ids: string[] = statusOrder.map(id => id.toLowerCase());
    if (new Set(ids).size !== ids.length) {
      return res.status(400).send(new ServerResponse(false, null, "Duplicate status IDs."));
    }

    const q = `
      WITH requested AS (
        SELECT id, ordinality - 1 AS sort_order FROM unnest($1::uuid[]) WITH ORDINALITY AS r(id, ordinality)
      ), allowed AS (
        SELECT r.id, r.sort_order FROM requested r
        JOIN team_default_task_statuses s ON s.id = r.id AND s.team_id = $2::uuid
      ), remaining AS (
        SELECT s.id, (SELECT COUNT(*) FROM requested) + ROW_NUMBER() OVER (ORDER BY s.sort_order, s.id) - 1 AS sort_order
        FROM team_default_task_statuses s
        WHERE s.team_id = $2::uuid
          AND NOT EXISTS (SELECT 1 FROM requested r WHERE r.id = s.id)
      ), updated AS (
        UPDATE team_default_task_statuses s
        SET sort_order = ordering.sort_order,
            updated_at = CURRENT_TIMESTAMP
        FROM (SELECT * FROM allowed UNION ALL SELECT * FROM remaining) ordering
        WHERE s.id = ordering.id
          AND s.team_id = $2::uuid
          AND (SELECT COUNT(*) FROM allowed) = (SELECT COUNT(*) FROM requested)
        RETURNING s.id
      )
      SELECT COUNT(*)::int AS updated_count FROM updated;
    `;

    const row = await TeamDefaultStatusesController.withTeamLock(teamId, async client => {
      const idByCategory = await TeamDefaultStatusesController.ensureTeamDefaultStatusesInTx(client, teamId);
      const resolvedIds = ids.map(id => idByCategory.get(id) ?? id);
      const result = await client.query(q, [resolvedIds, teamId]);
      return result.rows[0] ?? { updated_count: 0 };
    }, row => Boolean(row.updated_count));

    if (!row.updated_count) {
      return res.status(403).send(new ServerResponse(false, null, "Invalid status order for workspace."));
    }

    return res.status(200).send(new ServerResponse(true, row));
  }

  @HandleExceptions()
  public static async deleteById(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    const statusId = req.params.id;
    if (!teamId || !UUID_PATTERN.test(statusId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request."));
    }

    const outcome = await TeamDefaultStatusesController.withTeamLock(teamId, async client => {
      const idByCategory = await TeamDefaultStatusesController.ensureTeamDefaultStatusesInTx(client, teamId);
      const targetStatusId = idByCategory.get(statusId.toLowerCase()) ?? statusId;

      const currentRes = await client.query(
        `SELECT tds.category_id, COALESCE(stsc.is_cancelled, FALSE) AS is_cancelled
         FROM team_default_task_statuses tds
         INNER JOIN sys_task_status_categories stsc ON stsc.id = tds.category_id
         WHERE tds.id = $1::uuid AND tds.team_id = $2::uuid
         LIMIT 1`,
        [targetStatusId, teamId]
      );
      if (currentRes.rows.length === 0) {
        return { status: "not_found" as const };
      }

      const categoryId = currentRes.rows[0].category_id;
      const isCancelledCategory = Boolean(currentRes.rows[0].is_cancelled);
      if (!isCancelledCategory) {
        const countRes = await client.query(
          "SELECT COUNT(*)::int AS count FROM team_default_task_statuses WHERE team_id = $1::uuid AND category_id = $2::uuid",
          [teamId, categoryId]
        );
        if ((countRes.rows[0]?.count ?? 0) < 2) {
          return { status: "min_category" as const };
        }
      }

      await client.query(
        "DELETE FROM team_default_task_statuses WHERE id = $1::uuid AND team_id = $2::uuid",
        [targetStatusId, teamId]
      );
      return { status: "ok" as const, deletedId: targetStatusId };
    }, outcome => outcome.status === "ok");

    if (outcome.status === "not_found") {
      return res.status(404).send(new ServerResponse(false, null, "Status not found."));
    }
    if (outcome.status === "min_category") {
      return res.status(200).send(new ServerResponse(false, null, MIN_CATEGORY_ERROR));
    }

    return res.status(200).send(new ServerResponse(true, { id: outcome.deletedId }));
  }

  @HandleExceptions()
  public static async reset(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    if (!teamId) {
      return res.status(400).send(new ServerResponse(false, null, "Workspace not found."));
    }

    await TeamDefaultStatusesController.withTeamLock(teamId, async client => {
      await client.query("DELETE FROM team_default_task_statuses WHERE team_id = $1::uuid", [teamId]);
    });

    const defaults = await TeamDefaultStatusesController.fetchSystemDefaultStatuses();
    return res.status(200).send(new ServerResponse(true, defaults));
  }
}
