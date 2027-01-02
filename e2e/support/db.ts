import { Client } from 'pg';
import { DB } from './env';

/** License rows the E2E suite can put an organization into (keys of `sys_license_types`). */
export type LicenseKey = 'TRIAL' | 'FREE' | 'SELF_HOSTED';

/** Runs `work` with a short-lived connection to the E2E database. */
async function withDb<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ host: DB.host, port: DB.port, user: DB.user, password: DB.password, database: DB.name });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/**
 * Puts the organization owned by `ownerEmail` on a SaaS-style license, the way a self-hosted install
 * that still carries a legacy trial/free license key looks: TRIAL gets `trial_in_progress` and a
 * trial_expire_date `trialDays` ahead (9999 days, as the registration functions used to create).
 */
export async function setOrganizationLicense(
  ownerEmail: string,
  license: LicenseKey,
  options: { trialDays?: number } = {},
): Promise<void> {
  const trialDays = options.trialDays ?? 9999;
  await withDb(async (client) => {
    const status = license === 'TRIAL' ? 'trialing' : license === 'FREE' ? 'free' : 'active';
    const result = await client.query(
      `UPDATE organizations
          SET license_type_id     = (SELECT id FROM sys_license_types WHERE key = $1),
              subscription_status = $2,
              trial_in_progress   = $3,
              trial_expire_date   = CASE WHEN $3 THEN CURRENT_DATE + $4::INT ELSE NULL END
        WHERE user_id = (SELECT id FROM users WHERE LOWER(email) = LOWER($5))`,
      [license, status, license === 'TRIAL', trialDays, ownerEmail],
    );
    if (result.rowCount !== 1) throw new Error(`Expected to update one organization for ${ownerEmail}, updated ${result.rowCount}`);
  });
}

/**
 * Subscribes to the given webhook events of a project with a receiver that cannot be reached, so that
 * tests can read what was queued for delivery. Inserted directly: the API only accepts receivers that
 * resolve to a public address. Returns the webhook id.
 */
export async function subscribeWebhook(projectId: string, events: string[]): Promise<string> {
  return withDb(async (client) => {
    const result = await client.query(
      `INSERT INTO webhooks (team_id, organization_id, project_id, name, url, secret_encrypted, events)
       SELECT p.team_id, t.organization_id, p.id, 'E2E outbox', 'https://receiver.invalid/hook', 'unused', $2
         FROM projects p
        INNER JOIN teams t ON t.id = p.team_id
        WHERE p.id = $1
       RETURNING id`,
      [projectId, events],
    );
    if (result.rowCount !== 1) throw new Error(`Expected to subscribe one webhook for project ${projectId}`);
    return result.rows[0].id as string;
  });
}

/** Event types queued for a webhook, oldest first. */
export async function queuedWebhookEvents(webhookId: string): Promise<string[]> {
  return withDb(async (client) => {
    const result = await client.query(
      'SELECT event_type FROM webhook_deliveries WHERE webhook_id = $1 ORDER BY created_at, id',
      [webhookId],
    );
    return result.rows.map((row) => row.event_type as string);
  });
}

/** `tasks.updated_at` with the precision of the database. */
export async function taskUpdatedAt(taskId: string): Promise<string> {
  return withDb(async (client) => {
    const result = await client.query('SELECT updated_at::TEXT AS updated_at FROM tasks WHERE id = $1', [taskId]);
    return result.rows[0].updated_at as string;
  });
}
