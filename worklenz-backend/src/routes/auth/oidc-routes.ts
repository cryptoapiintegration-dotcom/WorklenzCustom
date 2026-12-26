import { NextFunction, Request, Response } from "express";
import passport from "passport";
import { OIDC_ERROR, OIDC_STRATEGY_NAME, classifyOidcError } from "../../passport/passport-strategies/passport-oidc";
import { isOidcEnabled } from "../../shared/oidc-config";
import { OIDC_CONTEXT_SESSION_KEY, buildOidcContext, buildOidcFailureRedirect, resolveReturnTo } from "../../shared/oidc-context";
import { log_error } from "../../shared/utils";

interface IOidcRouteDeps {
  /** Called after a successful login (audit log), like the Google/Apple callbacks. */
  onLoginSuccess?: (user: any) => void;
}

const notConfigured = (res: Response) => res.status(404).json({ message: "SSO sign-in is not configured" });

const failureRedirect = (res: Response, code: string) =>
  res.redirect(buildOidcFailureRedirect(process.env.LOGIN_FAILURE_REDIRECT, code));

/** GET /secure/oidc: stores the untrusted invitation/returnTo context in the session and redirects to the IdP. */
export const createOidcStartHandler = () => (req: Request, res: Response, next: NextFunction) => {
  if (!isOidcEnabled()) return notConfigured(res);
  if (!req.session) return failureRedirect(res, OIDC_ERROR.FAILED);

  // Invitation data is kept server-side: openid-client owns `state`, and nothing of it goes into the redirect URL.
  (req.session as any)[OIDC_CONTEXT_SESSION_KEY] = buildOidcContext(req.query as Record<string, unknown>);

  return passport.authenticate(OIDC_STRATEGY_NAME, { phase: "start" } as any, (err: any, _user: any, info: any) => {
    delete (req.session as any)?.[OIDC_CONTEXT_SESSION_KEY];
    return failureRedirect(res, err ? classifyOidcError(err) : info?.code || OIDC_ERROR.FAILED);
  })(req, res, next);
};

/** GET /secure/oidc/callback: completes the login. Every failure ends in LOGIN_FAILURE_REDIRECT?error=<code>. */
export const createOidcCallbackHandler = ({ onLoginSuccess }: IOidcRouteDeps = {}) =>
  (req: Request, res: Response, next: NextFunction) => {
    if (!isOidcEnabled()) return notConfigured(res);

    return passport.authenticate(OIDC_STRATEGY_NAME, { phase: "callback" } as any, (err: any, user: any, info: any) => {
      if (err) {
        log_error(err);
        return failureRedirect(res, classifyOidcError(err));
      }
      if (!user) return failureRedirect(res, info?.code || OIDC_ERROR.FAILED);

      const returnTo = info?.returnTo;
      // Passport regenerates the session id here; the invitation context was already consumed by the verify step.
      return req.logIn(user, (loginErr) => {
        if (loginErr) {
          log_error(loginErr);
          return failureRedirect(res, OIDC_ERROR.FAILED);
        }
        onLoginSuccess?.(user);
        return res.redirect(resolveReturnTo(returnTo, process.env.LOGIN_SUCCESS_REDIRECT));
      });
    })(req, res, next);
  };
