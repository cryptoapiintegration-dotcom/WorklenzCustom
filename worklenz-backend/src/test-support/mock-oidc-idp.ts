import { createHash, randomBytes } from "crypto";
import http from "http";
import { AddressInfo } from "net";
import { SignJWT, exportJWK, generateKeyPair, JWK, KeyLike } from "jose";

/**
 * Tiny in-process OpenID Provider for tests: discovery, JWKS, /authorize, /token (checks the PKCE
 * code_verifier against the recorded code_challenge) and /userinfo. Test-only; never imported by app code.
 */
export interface IAuthorizeRecord {
  query: Record<string, string>;
  code: string;
}

export interface IIssueOptions {
  claims?: Record<string, unknown>;
  /** Overrides the nonce put in the id_token (the one received on /authorize is used otherwise). */
  nonce?: string | null;
  /** Sign with a key that is not published in the JWKS. */
  signWithUnknownKey?: boolean;
  /** Change the payload after signing so the signature no longer matches. */
  tamperPayload?: boolean;
}

const CLIENT_ID = "worklenz-test-client";
const CLIENT_SECRET = "worklenz-test-secret";

let sharedKeys: Promise<{ signingKey: KeyLike; jwk: JWK; otherKey: KeyLike }> | undefined;

const b64url = (input: Buffer | string): string => Buffer.from(input).toString("base64url");

export class MockOidcIdp {
  static readonly clientId = CLIENT_ID;
  static readonly clientSecret = CLIENT_SECRET;

  private server: http.Server | null = null;
  private signingKey!: KeyLike;
  private jwk!: JWK;
  private otherKey!: KeyLike;
  private port = 0;

  readonly authorizeRequests: IAuthorizeRecord[] = [];
  readonly tokenRequests: Array<{ ok: boolean; reason?: string }> = [];
  readonly sensitiveRequestUrls: string[] = [];

  /** Applied to the id_token of the next /token responses. */
  issueOptions: IIssueOptions = {};
  /** Optionally make /authorize answer with an OAuth error instead of a code. */
  authorizeError: string | null = null;
  /** Claims returned by /userinfo (besides `sub`) for a valid access token; null makes /userinfo answer 401. */
  userinfoClaims: Record<string, unknown> | null = {};
  userinfoRequests = 0;
  /** Makes the discovery document advertise a different issuer than the URL it was served from. */
  discoveryIssuer: string | null = null;

  private readonly accessTokens = new Set<string>();
  private readonly codes = new Map<string, { challenge: string; nonce: string | null; redirectUri: string }>();

  get issuer(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  /** Reserves a free port without starting the IdP, so tests can bring it up later ("IdP was down"). */
  async reservePort(): Promise<number> {
    const probe = http.createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    this.port = (probe.address() as AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    return this.port;
  }

  async start(): Promise<void> {
    // RSA key generation is slow on small CI machines, so the keys are created once per test file.
    sharedKeys ??= (async () => {
      const pair = await generateKeyPair("RS256");
      return {
        signingKey: pair.privateKey,
        jwk: { ...(await exportJWK(pair.publicKey)), kid: "test-key-1", alg: "RS256", use: "sig" } as JWK,
        otherKey: (await generateKeyPair("RS256")).privateKey,
      };
    })();
    const keys = await sharedKeys;
    this.signingKey = keys.signingKey;
    this.jwk = keys.jwk;
    this.otherKey = keys.otherKey;

    this.server = http.createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(this.port, "127.0.0.1", resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  reset(): void {
    this.authorizeRequests.length = 0;
    this.tokenRequests.length = 0;
    this.codes.clear();
    this.issueOptions = {};
    this.authorizeError = null;
    this.discoveryIssuer = null;
    this.userinfoClaims = {};
    this.userinfoRequests = 0;
    this.accessTokens.clear();
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url || "/", this.issuer);
    try {
      if (url.pathname === "/.well-known/openid-configuration") return this.json(res, 200, this.discoveryDocument());
      if (url.pathname === "/jwks") return this.json(res, 200, { keys: [this.jwk] });
      if (url.pathname === "/authorize") return this.authorize(url, res);
      if (url.pathname === "/token" && req.method === "POST") return await this.token(req, res);
      if (url.pathname === "/userinfo") return this.userinfo(req, res);
      return this.json(res, 404, { error: "not_found" });
    } catch (error) {
      return this.json(res, 500, { error: "server_error", error_description: String((error as Error).message) });
    }
  }

  private userinfo(req: http.IncomingMessage, res: http.ServerResponse): void {
    this.userinfoRequests += 1;
    const token = (req.headers.authorization || "").replace(/^Bearer /, "");
    if (!this.userinfoClaims || !this.accessTokens.has(token)) return this.json(res, 401, { error: "invalid_token" });
    this.json(res, 200, { sub: "idp-user-1", ...this.userinfoClaims });
  }

  private discoveryDocument() {
    return {
      issuer: this.discoveryIssuer ?? this.issuer,
      authorization_endpoint: `${this.issuer}/authorize`,
      token_endpoint: `${this.issuer}/token`,
      userinfo_endpoint: `${this.issuer}/userinfo`,
      jwks_uri: `${this.issuer}/jwks`,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: ["openid", "profile", "email"],
    };
  }

  private authorize(url: URL, res: http.ServerResponse): void {
    const query = Object.fromEntries(url.searchParams.entries());
    const redirectUri = query.redirect_uri;
    this.sensitiveRequestUrls.push(url.toString());
    const target = new URL(redirectUri);

    if (this.authorizeError) {
      target.searchParams.set("error", this.authorizeError);
      if (query.state) target.searchParams.set("state", query.state);
      res.writeHead(302, { Location: target.toString() }).end();
      return;
    }

    const code = randomBytes(16).toString("hex");
    this.codes.set(code, { challenge: query.code_challenge || "", nonce: query.nonce || null, redirectUri });
    this.authorizeRequests.push({ query, code });
    target.searchParams.set("code", code);
    if (query.state) target.searchParams.set("state", query.state);
    res.writeHead(302, { Location: target.toString() }).end();
  }

  private async token(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));

    const fail = (reason: string) => {
      this.tokenRequests.push({ ok: false, reason });
      this.json(res, 400, { error: "invalid_grant", error_description: reason });
    };

    const basic = (req.headers.authorization || "").replace(/^Basic /, "");
    const [id, secret] = Buffer.from(basic, "base64").toString("utf8").split(":").map(decodeURIComponent);
    if (id !== CLIENT_ID || secret !== CLIENT_SECRET) return fail("bad client credentials");

    const record = this.codes.get(form.get("code") || "");
    if (!record) return fail("unknown code");
    this.codes.delete(form.get("code") as string); // single use
    if (form.get("redirect_uri") !== record.redirectUri) return fail("redirect_uri mismatch");

    const verifier = form.get("code_verifier") || "";
    const expected = createHash("sha256").update(verifier).digest("base64url");
    if (!record.challenge || !verifier || expected !== record.challenge) return fail("PKCE verification failed");

    const idToken = await this.signIdToken(record.nonce);
    this.tokenRequests.push({ ok: true });
    const accessToken = randomBytes(8).toString("hex");
    this.accessTokens.add(accessToken);
    this.json(res, 200, { access_token: accessToken, token_type: "Bearer", expires_in: 300, id_token: idToken });
  }

  private async signIdToken(authorizeNonce: string | null): Promise<string> {
    const options = this.issueOptions;
    const now = Math.floor(Date.now() / 1000);
    const nonce = options.nonce === undefined ? authorizeNonce : options.nonce;
    const payload: Record<string, unknown> = {
      sub: "idp-user-1",
      email: "person@example.com",
      email_verified: true,
      name: "Test Person",
      ...(nonce ? { nonce } : {}),
      ...options.claims,
    };
    // `undefined` in claims removes a default claim (e.g. a missing email_verified).
    for (const key of Object.keys(payload)) if (payload[key] === undefined) delete payload[key];

    const jwt = await new SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
      .setIssuer((payload.iss as string) || this.issuer)
      .setAudience((payload.aud as string) || CLIENT_ID)
      .setIssuedAt(now)
      .setExpirationTime(now + 300)
      .sign(options.signWithUnknownKey ? this.otherKey : this.signingKey);

    if (!options.tamperPayload) return jwt;
    const [header, body, signature] = jwt.split(".");
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    parsed.email = "attacker@example.com";
    return [header, b64url(JSON.stringify(parsed)), signature].join(".");
  }

  private json(res: http.ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) }).end(text);
  }
}
