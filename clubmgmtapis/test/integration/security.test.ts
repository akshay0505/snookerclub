import type { Express } from "express";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { ACCESS_RULE } from "../../src/middleware/guards.js";
import { ORIGIN, PASSWORD, setupTestApp } from "../helpers.js";

const ctx = setupTestApp();
afterAll(() => ctx.pool.end());

interface Layer {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: { handle: Record<symbol, unknown> }[];
  };
  handle: { stack?: Layer[] };
}

function collectRoutes(app: Express) {
  const out: { route: string; rule: unknown }[] = [];
  const walk = (stack: Layer[]) => {
    for (const layer of stack) {
      if (layer.route) {
        const methods = Object.keys(layer.route.methods).join(",").toUpperCase();
        out.push({
          route: `${methods} ${layer.route.path}`,
          rule: layer.route.stack[0]?.handle[ACCESS_RULE],
        });
      } else if (layer.handle?.stack) {
        walk(layer.handle.stack);
      }
    }
  };
  walk((app as unknown as { router: { stack: Layer[] } }).router.stack);
  return out;
}

describe("route table", () => {
  it("every route declares an access rule as its first handler", () => {
    const routes = collectRoutes(ctx.app);
    expect(routes.length).toBeGreaterThanOrEqual(14);
    const missing = routes.filter((r) => !r.rule).map((r) => r.route);
    expect(missing).toEqual([]);
  });
});

describe("CSRF protection", () => {
  const body = { username: "x", password: PASSWORD };

  it("rejects state-changing requests from a wrong origin", async () => {
    const res = await request(ctx.app)
      .post("/api/v1/auth/login")
      .set({ Origin: "https://evil.example", "X-Requested-With": "snooker-web" })
      .send(body);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  it("rejects requests without an Origin", async () => {
    const res = await request(ctx.app)
      .post("/api/v1/auth/login")
      .set({ "X-Requested-With": "snooker-web" })
      .send(body);
    expect(res.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
  });

  it("rejects requests missing X-Requested-With", async () => {
    const res = await request(ctx.app)
      .post("/api/v1/auth/login")
      .set({ Origin: ORIGIN })
      .send(body);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("CSRF_HEADER_MISSING");
  });
});

describe("CORS", () => {
  it("allows only the exact web origin, with credentials", async () => {
    const ok = await request(ctx.app).options("/api/v1/auth/login").set({
      Origin: ORIGIN,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type,x-requested-with",
    });
    expect(ok.headers["access-control-allow-origin"]).toBe(ORIGIN);
    expect(ok.headers["access-control-allow-credentials"]).toBe("true");

    const evil = await request(ctx.app)
      .options("/api/v1/auth/login")
      .set({ Origin: "https://evil.example", "Access-Control-Request-Method": "POST" });
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("plumbing", () => {
  it("health endpoints respond", async () => {
    expect((await request(ctx.app).get("/healthz")).body).toEqual({ status: "ok" });
    expect((await request(ctx.app).get("/readyz")).body).toEqual({ status: "ok", db: "ok" });
  });

  it("returns a request id, and reuses a sane incoming one", async () => {
    const res = await request(ctx.app).get("/healthz");
    expect(res.headers["x-request-id"]).toMatch(/[0-9a-f-]{36}/);
    const own = await request(ctx.app).get("/healthz").set("X-Request-Id", "abc-12345678");
    expect(own.headers["x-request-id"]).toBe("abc-12345678");
  });

  it("unknown routes and bad JSON use the standard error body", async () => {
    const nf = await request(ctx.app).get("/api/v1/nope");
    expect(nf.status).toBe(404);
    expect(nf.body).toEqual({
      error: { code: "NOT_FOUND", message: "Route not found", details: {} },
    });
    const bad = await request(ctx.app)
      .post("/api/v1/auth/login")
      .set({
        Origin: ORIGIN,
        "X-Requested-With": "snooker-web",
        "Content-Type": "application/json",
      })
      .send("{oops");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("INVALID_JSON");
  });

  it("sets security headers", async () => {
    const res = await request(ctx.app).get("/healthz");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("rate limits", () => {
  it("limits each signed-in session separately, so one busy phone does not block the others", async () => {
    const { buildApp } = await import("../../src/app.js");
    const { createLogger } = await import("../../src/lib/logger.js");
    const app = buildApp({
      config: { ...ctx.config, RATE_LIMIT_PER_MIN: 10, RATE_LIMIT_IP_PER_MIN: 1000 },
      db: ctx.db,
      logger: createLogger("silent"),
    });
    const busy = Array.from({ length: 12 }, () =>
      request(app).get("/healthz").set("Cookie", "sc_at=phone-one"),
    );
    const statuses = (await Promise.all(busy)).map((r) => r.status);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    // Another phone on the same IP is unaffected.
    expect((await request(app).get("/healthz").set("Cookie", "sc_at=phone-two")).status).toBe(200);
  });

  it("still caps a single IP overall", async () => {
    const { buildApp } = await import("../../src/app.js");
    const { createLogger } = await import("../../src/lib/logger.js");
    const app = buildApp({
      config: { ...ctx.config, RATE_LIMIT_PER_MIN: 1000, RATE_LIMIT_IP_PER_MIN: 10 },
      db: ctx.db,
      logger: createLogger("silent"),
    });
    const many = Array.from({ length: 12 }, (_, i) =>
      request(app).get("/healthz").set("Cookie", `sc_at=rotating-${i}`),
    );
    const res = await Promise.all(many);
    expect(res.filter((r) => r.status === 429).length).toBeGreaterThan(0);
    expect(res.find((r) => r.status === 429)!.body.error.code).toBe("RATE_LIMITED");
  });
});
