import { describe, expect, it } from "vitest";
import { purchaseUnits, stockStatus, unitCostPaise } from "../../src/modules/stock/ledger.js";

describe("stock maths", () => {
  it("converts boxes to selling units", () => {
    expect(purchaseUnits(5, 20)).toBe(100);
    expect(purchaseUnits(3, 1)).toBe(3);
  });

  it("rounds cost per unit to the nearest paisa, half up", () => {
    expect(unitCostPaise(30_000, 20)).toBe(1_500); // ₹300 box of 20 → ₹15
    expect(unitCostPaise(25_000, 3)).toBe(8_333); // 8333.33
    expect(unitCostPaise(50_000, 3)).toBe(16_667); // 16666.67
    expect(unitCostPaise(5, 2)).toBe(3); // 2.5 → 3
    expect(unitCostPaise(1_200, 1)).toBe(1_200);
  });

  it("works out ok / low / out / untracked", () => {
    const p = { trackStock: true, lowStockLevel: 5 };
    expect(stockStatus(p, 6)).toBe("ok");
    expect(stockStatus(p, 5)).toBe("low");
    expect(stockStatus(p, 0)).toBe("out");
    expect(stockStatus(p, -2)).toBe("out");
    expect(stockStatus({ trackStock: false, lowStockLevel: 5 }, 0)).toBe("untracked");
  });
});
