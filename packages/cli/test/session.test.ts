import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { parseGrant } from "../src/commands/admin.js";
import { credentialsPath, loadSession, saveSession } from "../src/session.js";
import { stubFetch, testIo } from "./helpers.js";

const BASE = "https://cms.example.com";
let home: string;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "plenary-cli-session-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function env(extra: Record<string, string> = {}) {
  return { XDG_CONFIG_HOME: home, PLENARY_BASE_URL: BASE, ...extra };
}

function stored() {
  return JSON.parse(readFileSync(path.join(home, "plenary", "credentials.json"), "utf8")) as Record<
    string,
    { refresh_token: string; identifier?: string }
  >;
}

const tokens = { status: "success", access_token: "acc-1", refresh_token: "ref-1" };
const meUser = { principal: "user", user_id: "u1", is_super_user: true, grants: [] };

describe("credential store", () => {
  it("writes under XDG_CONFIG_HOME with owner-only permissions", () => {
    const io = testIo({ env: env() });
    saveSession(io, BASE, { refresh_token: "r", identifier: "me" });
    const file = credentialsPath(io);
    expect(file).toBe(path.join(home, "plenary", "credentials.json"));
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(loadSession(io, BASE)?.refresh_token).toBe("r");
    expect(loadSession(io, "https://other")).toBeUndefined();
  });

  it("survives a corrupt file", () => {
    mkdirSync(path.join(home, "plenary"), { recursive: true });
    writeFileSync(path.join(home, "plenary", "credentials.json"), "{nope");
    expect(loadSession(testIo({ env: env() }), BASE)).toBeUndefined();
  });
});

describe("plenary login", () => {
  it("signs in with env credentials, stores only the refresh token, and says what the user is", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: tokens }, { status: 200, body: meUser }]);
    const io = testIo({ fetch, env: env({ PLENARY_USERNAME: "jane", PLENARY_PASSWORD: "pw" }) });
    expect(await run(["login"], io)).toBe(0);
    expect(calls[0]?.url).toBe(`${BASE}/api/v1/auth/login`);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ identifier: "jane", password: "pw" });
    expect((calls[1]?.init.headers as Record<string, string>).Authorization).toBe("Bearer acc-1");
    expect(stored()[BASE]).toMatchObject({ refresh_token: "ref-1", identifier: "jane" });
    expect(readFileSync(credentialsPath(io), "utf8")).not.toContain("acc-1");
    expect(io.out()).toBe(`logged in to ${BASE} as jane (super user)\n`);
  });

  it("walks otp_required → send → verify when a terminal answers the prompts", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: { status: "otp_required", challenge_id: "c1", otp_methods: { email: "j***@x", sms: "+1***" } } },
      { status: 200, body: { status: "otp_sent", otp_method: "sms" } },
      { status: 200, body: tokens },
      { status: 200, body: meUser },
    ]);
    // isTTY so the code prompt is allowed; readLine reads from the piped stdin either way.
    const io = testIo({ fetch, env: env({ PLENARY_USERNAME: "jane", PLENARY_PASSWORD: "pw" }), isTTY: true, stdinText: "482910\n" });
    expect(await run(["login", "--otp-method", "sms"], io)).toBe(0);
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ challenge_id: "c1", otp_method: "sms" });
    expect(JSON.parse(String(calls[2]?.init.body))).toEqual({ challenge_id: "c1", otp_code: "482910" });
    expect(stored()[BASE]?.refresh_token).toBe("ref-1");
  });

  it("refuses 2FA without a terminal, and a wrong password exits 1", async () => {
    const { fetch } = stubFetch([
      { status: 200, body: { status: "otp_sent", challenge_id: "c1", otp_methods: { email: "j***@x" } } },
      { status: 401, body: { error: { code: "invalid_credentials" } } },
    ]);
    const io = testIo({ fetch, env: env({ PLENARY_USERNAME: "jane", PLENARY_PASSWORD: "pw" }) });
    expect(await run(["login"], io)).toBe(2);
    expect(io.err()).toContain("2FA needs a terminal");
    expect(await run(["login"], io)).toBe(1);
    expect(io.err()).toContain("invalid_credentials (HTTP 401)");
    expect(existsSync(path.join(home, "plenary", "credentials.json"))).toBe(false);
  });

  it("needs an identifier and a password without a terminal", async () => {
    const io = testIo({ env: env() });
    expect(await run(["login"], io)).toBe(2);
    expect(io.err()).toContain("no identifier");
    expect(await run(["login", "-u", "jane"], io)).toBe(2);
    expect(io.err()).toContain("no password");
  });
});

describe("a stored session", () => {
  function withSession(extra: Record<string, string> = {}) {
    const io = testIo({ env: env(extra) });
    saveSession(io, BASE, { refresh_token: "ref-old", identifier: "jane" });
    return io;
  }

  it("is refreshed once per run, the rotated token written back, and used for admin routes", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: { status: "success", access_token: "acc-2", refresh_token: "ref-new" } },
      { status: 200, body: [{ site_key: "main", key: "admin", name: "Admin", is_system: true, grant_count: 3, assigned_user_count: 1 }] },
    ]);
    const io = { ...withSession({ PLENARY_SITE_KEY: "main" }), fetch };
    expect(await run(["roles", "list"], io)).toBe(0);
    expect(calls[0]?.url).toBe(`${BASE}/api/v1/auth/refresh`);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ refresh_token: "ref-old" });
    expect(calls[1]?.url).toBe(`${BASE}/api/v1/sites/main/roles`);
    expect((calls[1]?.init.headers as Record<string, string>).Authorization).toBe("Bearer acc-2");
    expect(stored()[BASE]?.refresh_token).toBe("ref-new");
    expect(io.out()).toContain("admin  Admin  3       1      system");
  });

  it("is used for content commands only when no key is configured; a key wins otherwise", async () => {
    const entry = { id: "e1", status: "draft", slug: null, title: null, updated_at: "t", data: {} };
    const { fetch, calls } = stubFetch([
      { status: 200, body: { status: "success", access_token: "acc-2", refresh_token: "ref-new" } },
      { status: 200, body: [entry] },
      { status: 200, body: [entry] },
    ]);
    const io = { ...withSession({ PLENARY_SITE_KEY: "main", PLENARY_LOCALE: "en" }), fetch };
    expect(await run(["entries", "list", "post"], io)).toBe(0);
    const viaSession = calls[1]?.init.headers as Headers;
    expect(viaSession.get("Authorization")).toBe("Bearer acc-2");
    expect(viaSession.get("X-API-KEY")).toBeNull();

    expect(await run(["entries", "list", "post", "--api-key", "pln_prv_k"], io)).toBe(0);
    expect(calls).toHaveLength(3);
    expect((calls[2]?.init.headers as Record<string, string>)["X-API-KEY"]).toBe("pln_prv_k");
  });

  it("is dropped with a clear message when the server refuses the refresh", async () => {
    const { fetch } = stubFetch([{ status: 401, body: { error: { code: "session_revoked" } } }]);
    const io = { ...withSession({ PLENARY_SITE_KEY: "main" }), fetch };
    expect(await run(["roles", "list"], io)).toBe(2);
    expect(io.err()).toContain("no longer valid (session_revoked): run `plenary login`");
    expect(stored()[BASE]).toBeUndefined();
  });

  it("admin routes refuse to run on a key alone", async () => {
    const io = testIo({ env: env({ PLENARY_CLI_API_KEY: "pln_prv_k", PLENARY_SITE_KEY: "main" }) });
    expect(await run(["roles", "list"], io)).toBe(2);
    expect(io.err()).toContain("needs a user session");
  });

  it("logout revokes and forgets; a second logout is a no-op", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: { status: "success" } }]);
    const io = { ...withSession(), fetch };
    expect(await run(["logout"], io)).toBe(0);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ refresh_token: "ref-old" });
    expect(stored()[BASE]).toBeUndefined();
    expect(await run(["logout"], io)).toBe(0);
    expect(io.out()).toContain(`no session for ${BASE}`);
  });

  it("whoami describes both credentials", async () => {
    const { fetch } = stubFetch([
      { status: 200, body: { principal: "api_key", key_type: "private", name: "Deploy", grants: [{}], sites: [] } },
      { status: 200, body: { status: "success", access_token: "acc-2", refresh_token: "ref-new" } },
      { status: 200, body: meUser },
    ]);
    const io = { ...withSession({ PLENARY_CLI_API_KEY: "pln_prv_k" }), fetch };
    expect(await run(["whoami"], io)).toBe(0);
    expect(io.out()).toContain('API key   private "Deploy" (1 grants), used for content commands');
    expect(io.out()).toContain("Session   jane (super user), used for admin commands\n");
  });
});

describe("plenary api-keys create", () => {
  it("parses grant specs", () => {
    expect(parseGrant("content:entries:read")).toEqual({ key: "content:entries:read" });
    expect(parseGrant("content:entries:read,site=main,model=post")).toEqual({
      key: "content:entries:read",
      site_key: "main",
      content_model_key: "post",
    });
    expect(() => parseGrant("x,bogus=1")).toThrow(/expected key/);
  });

  it("posts the key body and prints the secret alone on stdout", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: { status: "success", access_token: "acc-2", refresh_token: "ref-new" } },
      { status: 201, body: { id: "k1", name: "Deploy", key: "pln_prv_secret" } },
    ]);
    const io = testIo({ env: env(), fetch });
    saveSession(io, BASE, { refresh_token: "ref-old" });
    expect(
      await run(["api-keys", "create", "-n", "Deploy", "-g", "content:models:read", "-g", "content:entries:read,site=main", "--origin", "https://x"], io),
    ).toBe(0);
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({
      name: "Deploy",
      description: null,
      key_type: "private",
      is_active: true,
      expires_at: null,
      grants: [{ key: "content:models:read" }, { key: "content:entries:read", site_key: "main" }],
      allowed_origins: ["https://x"],
      rate_limit_per_minute: 0,
      include_drafts: false,
    });
    expect(io.out()).toBe("pln_prv_secret\n");
    expect(io.err()).toContain("not shown again");
  });

  it("sends --site after the subcommand as the key's site", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: { status: "success", access_token: "acc-2", refresh_token: "ref-new" } },
      { status: 201, body: { id: "k1", name: "Website", key: "pln_pub_secret" } },
    ]);
    const io = testIo({ env: env(), fetch });
    saveSession(io, BASE, { refresh_token: "ref-old" });
    expect(await run(["api-keys", "create", "-n", "Website", "-t", "public", "--site", "default"], io)).toBe(0);
    expect(JSON.parse(String(calls[1]?.init.body)).site_key).toBe("default");
  });
});
