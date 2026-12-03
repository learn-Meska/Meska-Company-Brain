import { describe, expect, it } from "vitest";
import {
  NAME_MAX,
  NAME_MIN,
  NAME_WIDTH,
  certDate,
  cleanNames,
  daysUntil,
  fillLine,
  inWindow,
  lineError,
  missingParts,
  nameSize,
  namesError,
  namesFromCsv,
  readyBy,
  textWidth,
  trainingKey,
} from "@/lib/certificate";

describe("certificate wording", () => {
  it("fills in the days and the last day's date like the template", () => {
    expect(fillLine("For Completing {days} Days of Meska’s AI Training", 2, "2026-12-06")).toBe("For Completing 2 Days of Meska’s AI Training");
    expect(fillLine("{date}", 2, "2026-12-06")).toBe("06-12-2026");
    expect(certDate("2027-01-18")).toBe("18-01-2027");
  });
  it("says 1 Day, not 1 Days", () => {
    expect(fillLine("For Completing {days} Days of Meska’s AI Training", 1, "2026-12-06")).toBe("For Completing 1 Day of Meska’s AI Training");
  });
  it("refuses unknown placeholders and long lines", () => {
    expect(lineError("For {days} days")).toBeNull();
    expect(lineError("For {day} days")).toMatch(/\{day\}/);
    expect(lineError("x".repeat(201))).toMatch(/200/);
  });
});

describe("names", () => {
  it("drops blanks and repeats, keeps the spelling", () => {
    expect(cleanNames(["  Amr  Khattab ", "", "amr khattab", "Nour Ali"])).toEqual(["Amr Khattab", "Nour Ali"]);
    expect(namesError([])).toMatch(/no names/);
  });
  it("capitalizes the first letter of every part of a name", () => {
    expect(cleanNames(["amr khattab", "AMR KHATTAB", "mohamed el-sayed", "sara o'neil", "Ronald McDonald", "nour  ALI"])).toEqual([
      "Amr Khattab",
      "Mohamed El-Sayed",
      "Sara O'neil",
      "Ronald McDonald",
      "Nour Ali",
    ]);
  });
  it("takes names pasted from Excel: first column, numbering dropped", () => {
    expect(cleanNames("1. amr khattab\tLead\tL&D\n2) nour ali\n- sara hassan\n\n".split("\n"))).toEqual(["Amr Khattab", "Nour Ali", "Sara Hassan"]);
  });
  it("reads the name column of a CSV, or the first column without a header", () => {
    expect(namesFromCsv([["﻿name", "title", "department"], ["Amr Khattab", "Lead", "L&D"], ["", "", ""], ["Nour Ali", "", ""]])).toEqual(["Amr Khattab", "Nour Ali"]);
    expect(namesFromCsv([["Amr Khattab"], ["Nour Ali"]])).toEqual(["Amr Khattab", "Nour Ali"]);
  });
  it("sizes a name to its length: full size when short, smaller when long, never below the minimum", () => {
    expect(nameSize("Amr Khattab")).toBe(NAME_MAX);
    const long = "Mohamed Abdelrahman El Sayed Mahmoud";
    expect(nameSize(long)).toBeLessThan(NAME_MAX);
    expect(textWidth(long, nameSize(long))).toBeLessThanOrEqual(NAME_WIDTH);
    expect(nameSize("A".repeat(80))).toBe(NAME_MIN);
  });
});

describe("timing", () => {
  it("keys a training by its deal, then its batch, then the day", () => {
    expect(trainingKey({ id: "b", deal_id: "d", batch_id: "x" })).toBe("d");
    expect(trainingKey({ id: "b", deal_id: null, batch_id: "x" })).toBe("x");
    expect(trainingKey({ id: "b", deal_id: null, batch_id: null })).toBe("b");
  });
  it("must be ready 3 days before the last day, checked from 6 days before until the last day", () => {
    expect(readyBy("2026-12-17")).toBe("2026-12-14");
    expect(daysUntil("2026-12-11", "2026-12-17")).toBe(6);
    expect(inWindow("2026-12-10", "2026-12-17")).toBe(false);
    expect(inWindow("2026-12-11", "2026-12-17")).toBe(true);
    expect(inWindow("2026-12-17", "2026-12-17")).toBe(true);
    expect(inWindow("2026-12-18", "2026-12-17")).toBe(false);
  });
  it("lists what is missing", () => {
    expect(missingParts({ live: true, days: 2, lastDate: "2026-12-06", names: 0, hasLogo: false })).toEqual(["the attendee list", "the client's logo"]);
    expect(missingParts({ live: true, days: 2, lastDate: "2026-12-06", names: 12, hasLogo: true })).toEqual([]);
  });
});
