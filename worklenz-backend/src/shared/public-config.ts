import { NextFunction, Request, Response } from "express";
import { ServerResponse } from "../models/server-response";
import { DEFAULT_OIDC_PROVIDER_LABEL, getOidcConfig } from "./oidc-config";
import { isSimplifiedUiEnabled } from "./simplified-ui";

/**
 * Operator-controlled lockdown flags for self-registration.
 *
 * - WORKLENZ_DISABLE_PUBLIC_SIGNUP: blocks brand-new account creation (email/password, Google, Apple).
 *   Invitation-based signup and existing-user login keep working.
 * - WORKLENZ_DISABLE_TEAM_CREATION: blocks POST /api/v1/teams.
 *
 * Both default to false and accept "true" or "1" (case-insensitive, surrounding whitespace ignored).
 * Flags are read on every call so they can be toggled per process/test without module reloads.
 */

export const SIGNUP_DISABLED_CODE = "PUBLIC_SIGNUP_DISABLED";
export const SIGNUP_DISABLED_MESSAGE = "Public signup is disabled on this server.";
export const TEAM_CREATION_DISABLED_CODE = "TEAM_CREATION_DISABLED";
export const TEAM_CREATION_DISABLED_MESSAGE = "Team creation is disabled on this server.";

export interface IPublicConfig {
  disable_public_signup: boolean;
  disable_team_creation: boolean;
  /** True when OIDC SSO is fully configured (see oidc-config.ts). Safe for anonymous visitors. */
  oidc_enabled: boolean;
  oidc_provider_label: string;
  /** WORKLENZ_SIMPLIFIED_UI: strict "true" only, default false. UI-only; APIs are unaffected. */
  simplified_ui: boolean;
}

function isFlagEnabled(value: string | undefined): boolean {
  const normalized = (value ?? "").trim().toLowerCase();
  return normalized === "true" || normalized === "1";
}

export function isPublicSignupDisabled(): boolean {
  return isFlagEnabled(process.env.WORKLENZ_DISABLE_PUBLIC_SIGNUP);
}

export function isTeamCreationDisabled(): boolean {
  return isFlagEnabled(process.env.WORKLENZ_DISABLE_TEAM_CREATION);
}

export function getPublicConfig(): IPublicConfig {
  const oidc = getOidcConfig();
  return {
    disable_public_signup: isPublicSignupDisabled(),
    disable_team_creation: isTeamCreationDisabled(),
    oidc_enabled: oidc !== null,
    oidc_provider_label: oidc?.providerLabel ?? DEFAULT_OIDC_PROVIDER_LABEL,
    simplified_ui: isSimplifiedUiEnabled(),
  };
}

/** Standard 403 body used by every signup/team-creation guard. */
export function signupDisabledResponse(): ServerResponse<{ code: string }> {
  return new ServerResponse(false, { code: SIGNUP_DISABLED_CODE }, SIGNUP_DISABLED_MESSAGE);
}

/**
 * True when the request body carries the three fields of an invitation-based signup.
 * This is only a routing hint for guards: the local-signup strategy still verifies the
 * invitation token against the database before any account is created.
 */
export function hasInvitationSignupFields(body: any): boolean {
  return (
    !!body &&
    typeof body.team_id === "string" && body.team_id.trim() !== "" &&
    typeof body.team_member_id === "string" && body.team_member_id.trim() !== "" &&
    typeof body.invitation_token === "string" && body.invitation_token.trim() !== ""
  );
}

/** Express middleware for POST /secure/signup and /secure/signup/check. */
export function rejectPublicSignupUnlessInvited(req: Request, res: Response, next: NextFunction): void {
  if (!isPublicSignupDisabled() || hasInvitationSignupFields(req.body)) return next();
  res.status(403).send(signupDisabledResponse());
}

/** Express middleware for POST /api/v1/teams. */
export function rejectTeamCreationWhenDisabled(_req: Request, res: Response, next: NextFunction): void {
  if (!isTeamCreationDisabled()) return next();
  res
    .status(403)
    .send(new ServerResponse(false, { code: TEAM_CREATION_DISABLED_CODE }, TEAM_CREATION_DISABLED_MESSAGE));
}

/** GET /api/v1/public/config handler. Unauthenticated, no secrets. */
export function publicConfigHandler(_req: Request, res: Response): Response {
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).send(new ServerResponse(true, getPublicConfig()));
}

/**
 * 403 for the browser OAuth callbacks (/secure/google/verify, /secure/apple/verify): browsers get a
 * small HTML page with a way back to login, API clients get the standard JSON body.
 */
export function sendOAuthSignupDisabled(req: Request, res: Response): void {
  res.status(403);
  res.format({
    html: () =>
      res.send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Signup disabled</title></head>` +
          `<body><p>${SIGNUP_DISABLED_MESSAGE}</p><p><a href="/auth/login">Back to login</a></p></body></html>`,
      ),
    default: () => res.send(signupDisabledResponse()),
  });
}
