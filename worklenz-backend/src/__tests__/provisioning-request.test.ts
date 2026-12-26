import { hashProvisioningRequest, parseProvisioningRequest } from "../services/provisioning/provisioning-request";

const base = {
  idempotency_key: "idem-12345678",
  name: "Acme",
  owner: { email: "Owner@Example.com", name: "Olga" },
  project: { name: "Onboarding" },
};

describe("provisioning request hash", () => {
  it("ignores key order, e-mail case, event order and omitted-versus-null fields", () => {
    const a = parseProvisioningRequest({ ...base, webhook: { url: "https://example.com/h", events: ["task.created", "project.created"] } });
    const b = parseProvisioningRequest({
      project: { name: "Onboarding", key: null },
      owner: { name: "Olga", email: "owner@example.com", avatar_url: null },
      name: "Acme",
      webhook: { events: ["project.created", "task.created", "task.created"], url: "https://example.com/h" },
      idempotency_key: "idem-12345678",
    });

    expect(hashProvisioningRequest(a)).toBe(hashProvisioningRequest(b));
  });

  it.each([
    ["workspace name", { name: "Other" }],
    ["owner name", { owner: { ...base.owner, name: "Other" } }],
    ["project key", { project: { name: "Onboarding", key: "ONB" } }],
    ["status list", { project: { name: "Onboarding", statuses: [{ name: "A", category: "todo" }, { name: "B", category: "done" }] } }],
    ["webhook", { webhook: { url: "https://example.com/h" } }],
  ])("changes when the %s changes", (_label, overrides) => {
    expect(hashProvisioningRequest(parseProvisioningRequest({ ...base, ...overrides })))
      .not.toBe(hashProvisioningRequest(parseProvisioningRequest(base)));
  });

  it("hashes omitted webhook events as null, so new event types never change the hash", () => {
    expect(parseProvisioningRequest({ ...base, webhook: { url: "https://example.com/h" } }).webhook?.events).toBeNull();
  });

  it("does not depend on the generated project key", () => {
    expect(parseProvisioningRequest(base).project.key).toBeNull();
  });
});
