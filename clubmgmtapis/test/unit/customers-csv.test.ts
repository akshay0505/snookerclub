import { describe, expect, it } from "vitest";
import { levenshtein, parseCsv, similarNames } from "../../src/modules/customers/csv.js";

describe("csv", () => {
  it("parses quotes, doubled quotes, commas in fields and CRLF", () => {
    expect(
      parseCsv('name,phone,amount\r\n"Mehta, Arjun",98765 43210,"1,250.50"\n"Say ""Hi""",,40\n\n'),
    ).toEqual([
      ["name", "phone", "amount"],
      ["Mehta, Arjun", "98765 43210", "1,250.50"],
      ['Say "Hi"', "", "40"],
    ]);
  });
});

describe("similar names", () => {
  it("catches likely duplicates and leaves different people alone", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(similarNames("Arjun Mehta", "arjun  mehta")).toBe(true);
    expect(similarNames("Arjun", "Arjun Mehta")).toBe(true);
    expect(similarNames("Ramesh Kumar", "Ramesh Kumaar")).toBe(true);
    expect(similarNames("Ravi", "Rahi")).toBe(true);
    expect(similarNames("Ravi", "Sunil")).toBe(false);
    expect(similarNames("Amit Shah", "Sumit Rao")).toBe(false);
  });
});
