import { SignJWT } from "jose";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  client,
  cookiesOf,
  createUser,
  loginAs,
  PASSWORD,
  resetDb,
  setupTestApp,
  WEB_HEADERS,
} from "../helpers.js";

const ctx = setupTestApp();
afterAll(() => ctx.pool.end());
beforeEach(() => resetDb(ctx));

const login = (username: string, password = PASSWORD) =>
  request(ctx.app).post("/api/v1/auth/login").set(WEB_HEADERS).send({ username, password });
const refreshWith = (rt: string) =>
  request(ctx.app)
    .post("/api/v1/auth/refresh")
    .set(WEB_HEADERS)
    .set("Cookie", `sc_rt=${rt}`)
    .send({});
const meWith = (at: string) => request(ctx.app).get("/api/v1/auth/me").set("Cookie", `sc_at=${at}`);

describe("login", () => {
  it("sets HttpOnly cookies and never returns tokens in the body", async () => {
    await createUser(ctx, { username: "Ravi", role: "worker" });
    const res = await login("ravi");
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      username: "Ravi",
      role: "worker",
      mustChangePassword: false,
    });
    expect(res.body.user.lastLoginAt).toBeTruthy();

    const c = cookiesOf(res);
    expect(c.sc_at!.attrs).toContain("httponly");
    expect(c.sc_at!.attrs).toContain("samesite=lax");
    expect(c.sc_at!.attrs).toContain("path=/");
    expect(c.sc_rt!.attrs).toContain("httponly");
    expect(c.sc_rt!.attrs).toContain("path=/api/v1/auth");
    const body = JSON.stringify(res.body);
    expect(body).not.toContain(c.sc_at!.value);
    expect(body).not.toContain(c.sc_rt!.value);
    expect(body).not.toContain("passwordHash");
  });

  it("returns the same generic error for wrong password, unknown user and inactive user", async () => {
    await createUser(ctx, { username: "ravi" });
    await createUser(ctx, { username: "gone", isActive: false });
    for (const [u, p] of [
      ["ravi", "Wrong-Pass-99"],
      ["nobody", PASSWORD],
      ["gone", PASSWORD],
    ] as const) {
      const res = await login(u, p);
      expect(res.status).toBe(401);
      expect(res.body.error).toEqual({
        code: "INVALID_CREDENTIALS",
        message: "Wrong username or password",
        details: {},
      });
    }
  });

  it("locks out after 5 failures, even with the right password", async () => {
    await createUser(ctx, { username: "locky" });
    for (let i = 0; i < 5; i++) expect((await login("locky", "Wrong-Pass-99")).status).toBe(401);
    const blocked = await login("locky");
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeTruthy();
  });

  it("validates the body", async () => {
    const res = await request(ctx.app)
      .post("/api/v1/auth/login")
      .set(WEB_HEADERS)
      .send({ username: "" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_FAILED");
  });
});

describe("session survival", () => {
  it("me works with the cookie and fails without", async () => {
    await createUser(ctx, { username: "ravi" });
    const c = await loginAs(ctx.app, "ravi");
    expect((await c.get("/api/v1/auth/me")).body.user.username).toBe("ravi");
    const anon = await request(ctx.app).get("/api/v1/auth/me");
    expect(anon.status).toBe(401);
    expect(anon.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("expired access token returns 401, refresh restores access", async () => {
    const user = await createUser(ctx, { username: "ravi" });
    const rt = cookiesOf(await login("ravi")).sc_rt!.value;

    const key = new TextEncoder().encode(ctx.config.JWT_ACCESS_SECRET);
    const past = Math.floor(Date.now() / 1000) - 3600;
    const expired = await new SignJWT({ role: "worker" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuer("snooker-api")
      .setAudience("sc-access")
      .setIssuedAt(past)
      .setExpirationTime(past + 900)
      .sign(key);
    const res = await meWith(expired);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("TOKEN_EXPIRED");

    const refreshed = await refreshWith(rt);
    expect(refreshed.status).toBe(200);
    const fresh = cookiesOf(refreshed);
    expect(fresh.sc_rt!.value).not.toBe(rt);
    expect((await meWith(fresh.sc_at!.value)).status).toBe(200);
  });

  it("reusing a refresh token revokes the whole family", async () => {
    await createUser(ctx, { username: "ravi" });
    const rt1 = cookiesOf(await login("ravi")).sc_rt!.value;
    const r2 = await refreshWith(rt1);
    expect(r2.status).toBe(200);
    const rt2 = cookiesOf(r2).sc_rt!.value;

    const reuse = await refreshWith(rt1);
    expect(reuse.status).toBe(401);
    expect(cookiesOf(reuse).sc_rt!.attrs).toContain("expires=thu, 01 jan 1970");
    // The legitimate newer token is now dead too.
    expect((await refreshWith(rt2)).status).toBe(401);
  });

  it("rejects a forged refresh token", async () => {
    expect((await refreshWith("not.a.jwt")).status).toBe(401);
    expect((await request(ctx.app).post("/api/v1/auth/refresh").set(WEB_HEADERS)).status).toBe(401);
  });

  it("logout revokes the family and clears cookies", async () => {
    await createUser(ctx, { username: "ravi" });
    const rt = cookiesOf(await login("ravi")).sc_rt!.value;
    const out = await request(ctx.app)
      .post("/api/v1/auth/logout")
      .set(WEB_HEADERS)
      .set("Cookie", `sc_rt=${rt}`);
    expect(out.status).toBe(204);
    const cleared = cookiesOf(out);
    expect(cleared.sc_at!.value).toBe("");
    expect(cleared.sc_rt!.value).toBe("");
    expect((await refreshWith(rt)).status).toBe(401);
  });
});

describe("deactivation", () => {
  it("a deactivated user is rejected on the very next request and cannot refresh", async () => {
    await createUser(ctx, { username: "boss", role: "admin" });
    const worker = await createUser(ctx, { username: "ravi" });
    const admin = await loginAs(ctx.app, "boss");
    const loginRes = await login("ravi");
    const { sc_at, sc_rt } = cookiesOf(loginRes);
    expect((await meWith(sc_at!.value)).status).toBe(200);

    expect((await admin.patch(`/api/v1/users/${worker.id}`, { isActive: false })).status).toBe(200);

    const next = await meWith(sc_at!.value);
    expect(next.status).toBe(401);
    expect(next.body.error.code).toBe("ACCOUNT_INACTIVE");
    expect((await refreshWith(sc_rt!.value)).status).toBe(401);
  });

  it("a role change takes effect immediately (role comes from the database)", async () => {
    await createUser(ctx, { username: "boss", role: "admin" });
    const other = await createUser(ctx, { username: "boss2", role: "admin" });
    const admin = await loginAs(ctx.app, "boss");
    const second = await loginAs(ctx.app, "boss2");
    expect((await second.get("/api/v1/users")).status).toBe(200);
    await admin.patch(`/api/v1/users/${other.id}`, { role: "worker" });
    expect((await second.get("/api/v1/users")).status).toBe(403);
  });
});

describe("change password", () => {
  it("forces a change before anything else, then works", async () => {
    await createUser(ctx, { username: "newbie", role: "admin", mustChangePassword: true });
    const c = await loginAs(ctx.app, "newbie");
    expect((await c.get("/api/v1/auth/me")).body.user.mustChangePassword).toBe(true);
    const blocked = await c.get("/api/v1/users");
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");
    expect((await c.get("/api/v1/settings")).status).toBe(200);

    const wrong = await c.post("/api/v1/auth/change-password", {
      currentPassword: "nope-nope-1",
      newPassword: "Pink-Ball-Six-6",
    });
    expect(wrong.status).toBe(422);
    const weak = await c.post("/api/v1/auth/change-password", {
      currentPassword: PASSWORD,
      newPassword: "password1",
    });
    expect(weak.body.error.code).toBe("WEAK_PASSWORD");

    const ok = await c.post("/api/v1/auth/change-password", {
      currentPassword: PASSWORD,
      newPassword: "Pink-Ball-Six-6",
    });
    expect(ok.status).toBe(200);
    expect(ok.body.user.mustChangePassword).toBe(false);
    expect((await c.get("/api/v1/users")).status).toBe(200);
    expect((await login("newbie")).status).toBe(401);
    expect((await login("newbie", "Pink-Ball-Six-6")).status).toBe(200);
  });

  it("logs out other devices", async () => {
    await createUser(ctx, { username: "ravi" });
    const otherDeviceRt = cookiesOf(await login("ravi")).sc_rt!.value;
    const c = await loginAs(ctx.app, "ravi");
    await c.post("/api/v1/auth/change-password", {
      currentPassword: PASSWORD,
      newPassword: "Pink-Ball-Six-6",
    });
    expect((await refreshWith(otherDeviceRt)).status).toBe(401);
    expect((await c.get("/api/v1/auth/me")).status).toBe(200);
  });
});

describe("client helper", () => {
  it("keeps cookies across requests like a browser", async () => {
    await createUser(ctx, { username: "ravi" });
    const c = client(ctx.app);
    await c.post("/api/v1/auth/login", { username: "ravi", password: PASSWORD });
    expect((await c.post("/api/v1/auth/refresh")).status).toBe(200);
    expect((await c.get("/api/v1/auth/me")).status).toBe(200);
  });
});

describe("cross-site cookie mode", () => {
  it("with COOKIE_SAMESITE=none, login and logout use SameSite=None; Secure; Partitioned", async () => {
    const { buildApp } = await import("../../src/app.js");
    const { createLogger } = await import("../../src/lib/logger.js");
    const app = buildApp({
      config: { ...ctx.config, COOKIE_SAMESITE: "none", COOKIE_SECURE: true },
      db: ctx.db,
      logger: createLogger("silent"),
    });
    await createUser(ctx, { username: "ravi" });
    const res = await request(app)
      .post("/api/v1/auth/login")
      .set(WEB_HEADERS)
      .send({ username: "ravi", password: PASSWORD });
    expect(res.status).toBe(200);
    const c = cookiesOf(res);
    for (const name of ["sc_at", "sc_rt"]) {
      expect(c[name]!.attrs).toContain("samesite=none");
      expect(c[name]!.attrs).toContain("secure");
      expect(c[name]!.attrs).toContain("partitioned");
      expect(c[name]!.attrs).toContain("httponly");
    }
    const out = await request(app)
      .post("/api/v1/auth/logout")
      .set(WEB_HEADERS)
      .set("Cookie", `sc_rt=${c.sc_rt!.value}`);
    const cleared = cookiesOf(out);
    expect(cleared.sc_at!.attrs).toContain("samesite=none");
    expect(cleared.sc_at!.attrs).toContain("partitioned");
    // The CSRF checks still apply: a foreign origin cannot log in even with cross-site cookies on.
    const evil = await request(app)
      .post("/api/v1/auth/login")
      .set({ Origin: "https://evil.example", "X-Requested-With": "snooker-web" })
      .send({ username: "ravi", password: PASSWORD });
    expect(evil.status).toBe(403);
  });
});
