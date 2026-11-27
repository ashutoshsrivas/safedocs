import { afterEach, describe, expect, it, vi } from "vitest";

const saved = { ...process.env };

afterEach(() => {
  process.env = { ...saved };
  vi.resetModules();
});

describe("env()", () => {
  it("treats blank values as not set instead of failing validation", async () => {
    process.env.BOOTSTRAP_ADMIN_PASSWORD = "";
    process.env.BOOTSTRAP_ADMIN_EMAIL = "";
    process.env.MFA_REQUIRED_ROLES = "";
    process.env.S3_BUCKET = "   ";
    const { env } = await import("@/server/env");
    const config = env();
    expect(config.BOOTSTRAP_ADMIN_PASSWORD).toBeUndefined();
    expect(config.BOOTSTRAP_ADMIN_EMAIL).toBeUndefined();
    expect(config.MFA_REQUIRED_ROLES).toEqual([]);
    expect(config.S3_BUCKET).toBeUndefined();
  });

  it("still rejects a password that is set but too short", async () => {
    process.env.BOOTSTRAP_ADMIN_PASSWORD = "short";
    const { env } = await import("@/server/env");
    expect(() => env()).toThrow(/BOOTSTRAP_ADMIN_PASSWORD/);
  });

  it("parses a role list", async () => {
    process.env.MFA_REQUIRED_ROLES = "SUPER_ADMIN, ISSUER";
    const { env } = await import("@/server/env");
    expect(env().MFA_REQUIRED_ROLES).toEqual(["SUPER_ADMIN", "ISSUER"]);
  });
});
