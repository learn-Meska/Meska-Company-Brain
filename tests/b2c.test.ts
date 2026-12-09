// B2C template cells: Excel dates and times (pure rules in src/lib/b2c.ts).
import { describe, expect, it } from "vitest";
import { cellDate, cellTime } from "@/lib/b2c";

const t = (h: number, m = 0) => new Date(Date.UTC(1899, 11, 30, h, m));

describe("B2C cells", () => {
  it("reads Excel dates, serials and text", () => {
    expect(cellDate(new Date(Date.UTC(2026, 10, 1)))).toBe("2026-11-01");
    expect(cellDate(46326)).toBe("2026-10-31");
    expect(cellDate("2027-02-21")).toBe("2027-02-21");
    expect(cellDate("1/11/2026")).toBe("2026-11-01");
    expect(cellDate("31/02/2026")).toBeNull();
    expect(cellDate("soon")).toBeNull();
  });
  it("reads Excel times, fractions and text", () => {
    expect(cellTime(t(19))).toBe("19:00");
    expect(cellTime(t(18, 30))).toBe("18:30");
    expect(cellTime(0.75)).toBe("18:00");
    expect(cellTime("7:00 PM")).toBe("19:00");
    expect(cellTime("12:00 AM")).toBe("00:00");
    expect(cellTime("23:00")).toBe("23:00");
    expect(cellTime("25:00")).toBeNull();
  });
});
