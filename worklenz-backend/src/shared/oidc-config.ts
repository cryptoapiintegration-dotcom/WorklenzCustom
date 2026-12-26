export const DEFAULT_OIDC_SCOPES = "openid profile email";
export const DEFAULT_OIDC_PROVIDER_LABEL = "SSO";

export interface IOidcConfig {
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
  scopes: string;
  providerLabel: string;
}

const readEnv = (name: string): string => (process.env[name] || "").trim();

/**
 * Returns the OIDC configuration, or null when OIDC is not (fully) configured.
 * OIDC counts as enabled only if the issuer, client id, client secret and callback URL are all set.
 * Evaluated on every call; nothing here touches the network.
 */
export const getOidcConfig = (): IOidcConfig | null => {
  const issuerUrl = readEnv("OIDC_ISSUER_URL");
  const clientId = readEnv("OIDC_CLIENT_ID");
  const clientSecret = readEnv("OIDC_CLIENT_SECRET");
  const callbackUrl = readEnv("OIDC_CALLBACK_URL");
  if (!issuerUrl || !clientId || !clientSecret || !callbackUrl) return null;

  return {
    issuerUrl,
    clientId,
    clientSecret,
    callbackUrl,
    scopes: readEnv("OIDC_SCOPES") || DEFAULT_OIDC_SCOPES,
    providerLabel: readEnv("OIDC_PROVIDER_LABEL") || DEFAULT_OIDC_PROVIDER_LABEL,
  };
};

export const isOidcEnabled = (): boolean => getOidcConfig() !== null;
