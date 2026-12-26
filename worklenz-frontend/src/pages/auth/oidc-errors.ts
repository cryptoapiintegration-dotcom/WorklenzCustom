export const OIDC_ERROR_CODES = [
  'oidc_unverified_email',
  'oidc_signup_disabled',
  'oidc_state_mismatch',
  'oidc_unavailable',
  'oidc_failed',
] as const;

export type OidcErrorCode = (typeof OIDC_ERROR_CODES)[number];

/** Returns the code when it is a known OIDC error code, otherwise null. */
export const parseOidcErrorCode = (value: string | null | undefined): OidcErrorCode | null =>
  OIDC_ERROR_CODES.find(code => code === value) ?? null;
