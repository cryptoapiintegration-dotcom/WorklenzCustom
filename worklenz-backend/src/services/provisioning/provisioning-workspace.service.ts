import createHttpError from "http-errors";
import { PoolClient } from "pg";
import db from "../../config/db";
import { generateProjectKey } from "../../utils/generate-project-key";
import { DUPLICATE_KEY_VALUE, LOG_DESCRIPTIONS } from "../../shared/constants";
import { WEBHOOK_EVENT_LIST } from "../webhooks/webhook-events";
import { validateWebhookUrlAsync } from "../webhooks/webhook-url-validator";
import { WebhookService, normalizeWebhookEvents } from "../webhooks/webhook.service";
import {
  IProvisioningRequest,
  IProvisioningStatus,
  STATUS_CATEGORY_FLAGS,
  StatusCategory,
  hashProvisioningRequest,
} from "./provisioning-request";

export interface IProvisionedStatus {
  id: string;
  name: string;
  category: StatusCategory;
  color_code: string | null;
  is_closed: boolean;
  sort_order: number;
}

export interface IProvisionedWebhook {
  id: string;
  url: string;
  events: string[];
  /** Plaintext secret. Present only in the response that created the webhook. */
  secret?: string;
}

export interface IProvisionedWorkspace {
  workspace: { organization_id: string; team_id: string };
  owner_user_id: string;
  project: { id: string; name: string; statuses: IProvisionedStatus[] };
  webhook?: IProvisionedWebhook;
  created: boolean;
}

// projects.color_code is NOT NULL and create_project() does not default it.
const DEFAULT_PROJECT_COLOR = "#70a6f3";

interface IIdempotencyRow {
  request_hash: string;
  organization_id: string | null;
  team_id: string | null;
  owner_user_id: string | null;
  project_id: string | null;
  webhook_id: string | null;
}

/** register_user() reports an existing account through RAISE 'EMAIL_EXISTS_ERROR:<email>'. */
const emailExistsError = () =>
  createHttpError(409, "owner.email already belongs to an existing user; existing users are never attached as owners");

const isEmailExistsError = (error: unknown): boolean => {
  const { message, code, constraint } = (error ?? {}) as { message?: string; code?: string; constraint?: string };
  if (typeof message === "string" && message.includes("EMAIL_EXISTS_ERROR")) return true;
  // Two different idempotency keys racing on the same new email: the loser hits the users unique index.
  return code === DUPLICATE_KEY_VALUE && typeof constraint === "string" && constraint.includes("email");
};

interface IQueryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;
}

const loadStatuses = async (
  queryable: IQueryable,
  projectId: string,
): Promise<IProvisionedStatus[]> => {
  const result = await queryable.query(
    `SELECT ts.id,
            ts.name,
            CASE WHEN c.is_todo THEN 'todo'
                 WHEN c.is_doing THEN 'doing'
                 WHEN c.is_done THEN 'done'
                 ELSE 'cancelled' END AS category,
            ts.color_code,
            ts.is_closed,
            ts.sort_order
     FROM task_statuses ts
     JOIN sys_task_status_categories c ON c.id = ts.category_id
     WHERE ts.project_id = $1
     ORDER BY ts.sort_order, ts.name`,
    [projectId],
  );
  return result.rows;
};

const replaceStatuses = async (
  client: PoolClient,
  projectId: string,
  teamId: string,
  statuses: IProvisioningStatus[],
): Promise<void> => {
  await client.query("DELETE FROM task_statuses WHERE project_id = $1", [projectId]);

  for (const [index, status] of statuses.entries()) {
    const flag = STATUS_CATEGORY_FLAGS[status.category];
    // The flag name comes from the fixed STATUS_CATEGORY_FLAGS map, never from the request.
    await client.query(
      `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code, is_closed)
       VALUES ($1, $2, $3, (SELECT id FROM sys_task_status_categories WHERE ${flag} IS TRUE LIMIT 1), $4, $5, $6)`,
      [status.name, projectId, teamId, index, status.color_code, status.is_closed],
    );
  }
};

const loadWebhook = async (webhookId: string): Promise<IProvisionedWebhook | undefined> => {
  const result = await db.query("SELECT id, url, events FROM webhooks WHERE id = $1", [webhookId]);
  return result.rows[0];
};

const findIdempotencyRow = async (queryable: IQueryable, key: string): Promise<IIdempotencyRow | undefined> => {
  const result = await queryable.query(
    `SELECT request_hash, organization_id, team_id, owner_user_id, project_id, webhook_id
     FROM provisioning_workspaces
     WHERE idempotency_key = $1`,
    [key],
  );
  return result.rows[0] as IIdempotencyRow | undefined;
};

const replay = async (row: IIdempotencyRow, requestHash: string): Promise<IProvisionedWorkspace> => {
  if (row.request_hash !== requestHash) {
    throw createHttpError(409, "idempotency_key was already used with a different request payload");
  }
  if (!row.organization_id || !row.team_id || !row.owner_user_id || !row.project_id) {
    throw createHttpError(410, "The workspace created for this idempotency_key no longer exists");
  }

  const project = await db.query("SELECT id, name FROM projects WHERE id = $1", [row.project_id]);
  if (!project.rows[0]) {
    throw createHttpError(410, "The workspace created for this idempotency_key no longer exists");
  }

  const webhook = row.webhook_id ? await loadWebhook(row.webhook_id) : undefined;
  return {
    workspace: { organization_id: row.organization_id, team_id: row.team_id },
    owner_user_id: row.owner_user_id,
    project: { ...project.rows[0], statuses: await loadStatuses(db, row.project_id) },
    ...(webhook ? { webhook } : {}),
    created: false,
  };
};

export class ProvisioningWorkspaceService {
  /**
   * Creates the owner account, organization, team, initial project and optional webhook in one transaction.
   *
   * The idempotency row is inserted first: its unique constraint makes concurrent first-time requests with the
   * same key queue behind each other, and the losers replay the winner's committed result. A failure rolls
   * back everything, including the idempotency row, so the same key can be retried.
   */
  public static async createWorkspace(request: IProvisioningRequest): Promise<IProvisionedWorkspace> {
    const requestHash = hashProvisioningRequest(request);

    // Fast path: a known key is replayed without re-resolving the webhook host, which may have changed since.
    const known = await findIdempotencyRow(db, request.idempotencyKey);
    if (known) return replay(known, requestHash);

    // The DNS-based SSRF check runs before BEGIN, so it never holds a pooled connection or the idempotency row lock.
    // A rejected URL fails fast with 400 and nothing is created.
    const webhook = request.webhook
      ? {
        target: await validateWebhookUrlAsync(request.webhook.url),
        events: normalizeWebhookEvents(request.webhook.events ?? WEBHOOK_EVENT_LIST.map((descriptor) => descriptor.event)),
      }
      : undefined;

    const client = await db.connect();
    let existing: IIdempotencyRow | undefined;

    try {
      await client.query("BEGIN");

      const inserted = await client.query(
        `INSERT INTO provisioning_workspaces (idempotency_key, request_hash)
         VALUES ($1, $2)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [request.idempotencyKey, requestHash],
      );

      if (inserted.rows[0]) {
        const result = await ProvisioningWorkspaceService.createInTransaction(
          client,
          inserted.rows[0].id as string,
          request,
          webhook,
        );
        await client.query("COMMIT");
        return result;
      }

      // ON CONFLICT waited for any in-flight insert, so the committed row is visible here.
      existing = await findIdempotencyRow(client, request.idempotencyKey);
      await client.query("ROLLBACK");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (isEmailExistsError(error)) throw emailExistsError();
      throw error;
    } finally {
      client.release();
    }

    return replay(existing as IIdempotencyRow, requestHash);
  }

  private static async createInTransaction(
    client: PoolClient,
    idempotencyRowId: string,
    request: IProvisioningRequest,
    webhookInput?: { target: { normalizedUrl: string }; events: string[] },
  ): Promise<IProvisionedWorkspace> {
    // password: null leaves the account without a password hash, so it cannot sign in with a password.
    const registered = await client.query("SELECT register_user($1::json) AS user", [
      JSON.stringify({
        name: request.owner.name,
        email: request.owner.email,
        team_name: request.name,
        password: null,
      }),
    ]);
    const owner = registered.rows[0].user as { id: string; team_id: string };

    // There is no browser session to run the setup wizard, and the project already exists.
    await client.query(
      "UPDATE users SET avatar_url = $2, setup_completed = TRUE WHERE id = $1",
      [owner.id, request.owner.avatarUrl],
    );

    const organization = await client.query("SELECT organization_id FROM teams WHERE id = $1", [owner.team_id]);
    const organizationId = organization.rows[0].organization_id as string;

    // projects.status_id is NOT NULL; take the same defaults the project form preselects.
    const defaults = await client.query(
      `SELECT (SELECT id FROM sys_project_statuses WHERE is_default IS TRUE LIMIT 1) AS status_id,
              (SELECT id FROM sys_project_healths WHERE is_default IS TRUE LIMIT 1) AS health_id`,
    );

    const key = request.project.key ?? generateProjectKey(request.project.name, []);
    const created = await client.query("SELECT create_project($1::json) AS project", [
      JSON.stringify({
        name: request.project.name,
        key,
        color_code: DEFAULT_PROJECT_COLOR,
        status_id: defaults.rows[0].status_id,
        health_id: defaults.rows[0].health_id,
        user_id: owner.id,
        team_id: owner.team_id,
        project_created_log: LOG_DESCRIPTIONS.PROJECT_CREATED,
      }),
    ]);
    const projectId = created.rows[0].project.id as string;

    if (request.project.statuses) {
      await replaceStatuses(client, projectId, owner.team_id, request.project.statuses);
    }

    let webhook: IProvisionedWebhook | undefined;
    if (request.webhook && webhookInput) {
      // Team-scoped (no project_id). The insert runs on this transaction, so a rejected URL rolls everything back.
      const createdWebhook = await WebhookService.createWebhook({
        teamId: owner.team_id,
        organizationId,
        createdBy: owner.id,
        name: request.webhook.name,
        url: request.webhook.url,
        events: webhookInput.events,
        validatedTarget: webhookInput.target,
        client,
      });
      webhook = {
        id: createdWebhook.id,
        url: createdWebhook.url,
        events: createdWebhook.events,
        secret: createdWebhook.secret,
      };
    }

    await client.query(
      `UPDATE provisioning_workspaces
       SET organization_id = $2, team_id = $3, owner_user_id = $4, project_id = $5, webhook_id = $6
       WHERE id = $1`,
      [idempotencyRowId, organizationId, owner.team_id, owner.id, projectId, webhook?.id ?? null],
    );

    return {
      workspace: { organization_id: organizationId, team_id: owner.team_id },
      owner_user_id: owner.id,
      project: { id: projectId, name: request.project.name, statuses: await loadStatuses(client, projectId) },
      ...(webhook ? { webhook } : {}),
      created: true,
    };
  }
}
