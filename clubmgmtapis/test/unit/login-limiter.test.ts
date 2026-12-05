import { describe, expect, it } from "vitest";
import { createLoginLimiter } from "../../src/modules/auth/login-limiter.js";

describe("login limiter", () => {
  it("blocks after 5 failures for 15 minutes, keyed by username and IP", () => {
    let now = 0;
    const l = createLoginLimiter({ now: () => now });
    const k = l.key("Ravi", "1.1.1.1");
    expect(k).toBe(l.key("ravi ", "1.1.1.1"));
    for (let i = 0; i < 4; i++) l.recordFailure(k);
    expect(l.retryAfterSeconds(k)).toBe(0);
    l.recordFailure(k);
    expect(l.retryAfterSeconds(k)).toBe(900);
    expect(l.retryAfterSeconds(l.key("ravi", "2.2.2.2"))).toBe(0);
    now = 15 * 60_000;
    expect(l.retryAfterSeconds(k)).toBe(0);
  });

  it("reset clears failures", () => {
    const l = createLoginLimiter();
    const k = l.key("a", "ip");
    for (let i = 0; i < 5; i++) l.recordFailure(k);
    l.reset(k);
    expect(l.retryAfterSeconds(k)).toBe(0);
  });
});
