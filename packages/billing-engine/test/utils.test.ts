import { describe, expect, it } from "vitest";
import { businessDate, formatPaise, parseRupeesToPaise } from "../src/index.js";

describe("businessDate", () => {
  it("uses the club-local date of the close time minus the cut-off hours", () => {
    // 01:00 IST on 11 March → previous business day
    expect(businessDate(new Date("2026-03-10T19:30:00Z"), "Asia/Kolkata", 6)).toBe("2026-03-10");
    // 06:00 IST exactly → new business day
    expect(businessDate(new Date("2026-03-11T00:30:00Z"), "Asia/Kolkata", 6)).toBe("2026-03-11");
    // 05:59 IST → previous
    expect(businessDate(new Date("2026-03-11T00:29:00Z"), "Asia/Kolkata", 6)).toBe("2026-03-10");
    // 23:30 IST → same day
    expect(businessDate(new Date("2026-03-10T18:00:00Z"), "Asia/Kolkata", 6)).toBe("2026-03-10");
    // cut-off 0 → plain local date
    expect(businessDate(new Date("2026-03-10T19:30:00Z"), "Asia/Kolkata", 0)).toBe("2026-03-11");
  });
});

describe("money", () => {
  it("formats paise as rupees", () => {
    expect(formatPaise(37_500)).toBe("₹375");
    expect(formatPaise(13_333)).toBe("₹133.33");
    expect(formatPaise(123_456_70)).toBe("₹1,23,456.70");
    expect(formatPaise(-5_000)).toBe("-₹50");
    expect(formatPaise(0)).toBe("₹0");
  });

  it("parses rupee text to integer paise without floating point errors", () => {
    expect(parseRupeesToPaise("200")).toBe(20_000);
    expect(parseRupeesToPaise("200.5")).toBe(20_050);
    expect(parseRupeesToPaise("0.29")).toBe(29);
    expect(parseRupeesToPaise(" 1,250.75 ")).toBe(125_075);
    expect(parseRupeesToPaise("₹40")).toBe(4_000);
    expect(parseRupeesToPaise("")).toBeNull();
    expect(parseRupeesToPaise("1.234")).toBeNull();
    expect(parseRupeesToPaise("abc")).toBeNull();
    expect(parseRupeesToPaise("-5")).toBeNull();
  });
});
