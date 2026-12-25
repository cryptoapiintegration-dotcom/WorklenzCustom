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
