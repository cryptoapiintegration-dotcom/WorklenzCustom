import {
  hashProvisioningTokenRequest,
  hashProvisioningUserRequest,
  parseProvisioningTokenRequest,
  parseProvisioningUserRequest,
} from "../services/provisioning/provisioning-user-request";

const TEAM = "5b0f0f0e-7d63-4c4e-8f6a-0d2f6b1a7c3e";
const PROJECT_A = "11111111-1111-4111-8111-111111111111";
const PROJECT_B = "22222222-2222-4222-8222-222222222222";

const base = {
  workspace: { team_id: TEAM },
  idempotency_key: "idem-12345678",
  email: "Ada@Example.com",
  name: "Ada",
};

describe("provisioning user request", () => {
  it("normalizes e-mail, role and project ids and applies the defaults", () => {
    const request = parseProvisioningUserRequest({
      ...base, role: " Admin ", project_ids: [PROJECT_B.toUpperCase(), PROJECT_A, PROJECT_B],
    });

    expect(request).toEqual({
      workspace: { teamId: TEAM }, idempotencyKey: "idem-12345678", email: "ada@example.com", name: "Ada", role: "admin",
      avatarUrl: null, isBot: false, projectIds: [PROJECT_A, PROJECT_B], allowAdditionalOwner: false,
    });
    expect(parseProvisioningUserRequest(base).role).toBe("member");
  });

  it("accepts the workspace idempotency key as the selector", () => {
    expect(parseProvisioningUserRequest({ ...base, workspace: { idempotency_key: "workspace-key-1" } }).workspace)
      .toEqual({ workspaceKey: "workspace-key-1" });
  });

  it("hashes equal requests equally regardless of key order, e-mail case and project order", () => {
    const a = parseProvisioningUserRequest({ ...base, project_ids: [PROJECT_A, PROJECT_B], is_bot: false });
    const b = parseProvisioningUserRequest({
      is_bot: null, project_ids: [PROJECT_B, PROJECT_A], name: "Ada", email: "ada@example.com",
      idempotency_key: "idem-12345678", workspace: { team_id: TEAM },
    });

    expect(hashProvisioningUserRequest(a, TEAM)).toBe(hashProvisioningUserRequest(b, TEAM));
  });

  it("hashes the same request addressed by team id or by workspace key identically, and per team", () => {
    const byTeam = parseProvisioningUserRequest(base);
    const byKey = parseProvisioningUserRequest({ ...base, workspace: { idempotency_key: "workspace-key-1" } });

    expect(hashProvisioningUserRequest(byTeam, TEAM)).toBe(hashProvisioningUserRequest(byKey, TEAM));
    expect(hashProvisioningUserRequest(byTeam, TEAM)).not.toBe(hashProvisioningUserRequest(byTeam, PROJECT_A));
  });

  it.each([
    ["name", { name: "Other" }],
    ["role", { role: "admin" }],
    ["avatar", { avatar_url: "https://example.com/a.png" }],
    ["is_bot", { is_bot: true }],
    ["projects", { project_ids: [PROJECT_A] }],
    ["allow_additional_owner", { allow_additional_owner: true }],
  ])("changes the hash when %s changes", (_label, overrides) => {
    const original = hashProvisioningUserRequest(parseProvisioningUserRequest(base), TEAM);
    expect(hashProvisioningUserRequest(parseProvisioningUserRequest({ ...base, ...overrides }), TEAM)).not.toBe(original);
  });

  it.each([
    ["a missing key", { idempotency_key: undefined }],
    ["a short key", { idempotency_key: "short" }],
    ["a bad e-mail", { email: "nope" }],
    ["an e-mail without a domain dot", { email: "a@b" }],
    ["an unknown role", { role: "root" }],
    ["a guest role", { role: "guest" }],
    ["an ftp avatar", { avatar_url: "ftp://example.com/a.png" }],
    ["too many projects", { project_ids: Array.from({ length: 101 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`) }],
    ["a NUL byte in the name", { name: "a\0b" }],
  ])("rejects %s with a 400", (_label, overrides) => {
    expect(() => parseProvisioningUserRequest({ ...base, ...overrides })).toThrow(expect.objectContaining({ statusCode: 400 }));
  });
});

describe("provisioning token request", () => {
  const token = { team_id: TEAM, user_id: PROJECT_A, name: " PAT ", idempotency_key: "idem-12345678" };

  it("trims the name, lowercases the ids and ignores scopes and expiry from the client", () => {
    const request = parseProvisioningTokenRequest({ ...token, team_id: TEAM.toUpperCase(), scopes: ["read"], expires_at: "2099-01-01" });

    expect(request).toEqual({ idempotencyKey: "idem-12345678", teamId: TEAM, userId: PROJECT_A, name: "PAT" });
  });

  it("changes the hash with the user or the name only", () => {
    const original = hashProvisioningTokenRequest(parseProvisioningTokenRequest(token));

    expect(hashProvisioningTokenRequest(parseProvisioningTokenRequest({ ...token, idempotency_key: "another-key-1" }))).toBe(original);
    expect(hashProvisioningTokenRequest(parseProvisioningTokenRequest({ ...token, name: "Other" }))).not.toBe(original);
    expect(hashProvisioningTokenRequest(parseProvisioningTokenRequest({ ...token, user_id: PROJECT_B }))).not.toBe(original);
  });

  it.each([
    ["a missing name", { name: undefined }],
    ["a missing team_id", { team_id: undefined }],
    ["a missing user_id", { user_id: undefined }],
    ["a malformed user_id", { user_id: "nope" }],
    ["a missing key", { idempotency_key: undefined }],
  ])("rejects %s with a 400", (_label, overrides) => {
    expect(() => parseProvisioningTokenRequest({ ...token, ...overrides })).toThrow(expect.objectContaining({ statusCode: 400 }));
  });
});
