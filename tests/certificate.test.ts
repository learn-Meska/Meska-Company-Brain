import { describe, expect, it } from "vitest";
import {
  clientRequestEmail,
  handoffReminder,
  LOGO_AREA,
  LOGO_MAX_H,
  LOGO_MAX_W,
  cleanLogo,
  logoSize,
  addedSince,
  newNames,
  certStage,
  NAME_MAX,
  NAME_MIN,
  NAME_WIDTH,
  certDate,
  cleanNames,
  daysUntil,
  fillLine,
  inWindow,
  logoReadsOnNavy,
  solidBackground,
  whitenLogo,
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
    expect(daysUntil("2026-12-12", "2026-12-17")).toBe(5);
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

describe("logo on the navy", () => {
  // w × h RGBA picture: background colour, with a centre block in the logo colour
  function picture(bg: [number, number, number, number], fg: [number, number, number, number], w = 20, h = 10) {
    const d = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const c = x > 4 && x < 15 && y > 2 && y < 8 ? fg : bg;
        d.set(c, (y * w + x) * 4);
      }
    return { d, w, h };
  }
  const at = (p: { d: Uint8Array; w: number }, x: number, y: number) => [...p.d.slice((y * p.w + x) * 4, (y * p.w + x) * 4 + 4)];

  it("keeps a logo that already stands out (white or bright on transparent)", () => {
    const p = picture([0, 0, 0, 0], [255, 255, 255, 255]);
    expect(logoReadsOnNavy(p.d, p.w, p.h)).toBe(true);
    const orange = picture([0, 0, 0, 0], [245, 158, 11, 255]);
    expect(logoReadsOnNavy(orange.d, orange.w, orange.h)).toBe(true);
    const red = picture([0, 0, 0, 0], [200, 16, 46, 255]); // only just shows on the navy
    expect(logoReadsOnNavy(red.d, red.w, red.h)).toBe(false);
  });
  it("turns a dark logo on a transparent background white, keeping its shape", () => {
    const p = picture([0, 0, 0, 0], [10, 30, 90, 255]);
    expect(logoReadsOnNavy(p.d, p.w, p.h)).toBe(false);
    expect(whitenLogo(p.d, p.w, p.h)).toBe(true);
    expect(at(p, 10, 5)).toEqual([255, 255, 255, 255]);
    expect(at(p, 0, 0)[3]).toBe(0);
  });
  it("removes a JPG's white box and turns the dark logo white", () => {
    const p = picture([255, 255, 255, 255], [20, 20, 20, 255]);
    expect(solidBackground(p.d, p.w, p.h)).toEqual([255, 255, 255]);
    expect(logoReadsOnNavy(p.d, p.w, p.h)).toBe(false);
    expect(whitenLogo(p.d, p.w, p.h)).toBe(true);
    expect(at(p, 0, 0)[3]).toBe(0);
    expect(at(p, 10, 5)).toEqual([255, 255, 255, 255]);
  });
  it("leaves an opaque photo with no solid background alone", () => {
    const p = picture([10, 10, 10, 255], [20, 20, 20, 255]);
    p.d.set([200, 0, 0, 255], 0); // corners differ
    expect(whitenLogo(p.d, p.w, p.h)).toBe(false);
  });
});

describe("cleanLogo", () => {
  // a dark logo in a white box, with black bars left and right (a picture taken from a website)
  function boxed() {
    const w = 60, h = 30;
    const d = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const bar = x < 10 || x >= 50;
        const logo = x >= 20 && x < 40 && y >= 10 && y < 20 && !(x >= 27 && x < 33 && y >= 13 && y < 17);
        d.set(bar ? [0, 0, 0, 255] : logo ? [12, 30, 90, 255] : [255, 255, 255, 255], (y * w + x) * 4);
      }
    return { d, w, h };
  }
  it("peels the bars and the box, cuts to the logo and turns it white", () => {
    const p = boxed();
    const l = cleanLogo(p.d, p.w, p.h);
    expect([l.width, l.height]).toEqual([20, 10]);
    expect(l.cleaned).toBe(true);
    expect(l.whitened).toBe(true);
    const px = (x: number, y: number) => [...l.data.slice((y * l.width + x) * 4, (y * l.width + x) * 4 + 4)];
    expect(px(0, 0)).toEqual([255, 255, 255, 255]);
    expect(px(10, 5)[3]).toBe(0); // the hole inside the logo is cleared too
  });
  it("only trims a logo that's already cut out", () => {
    const d = new Uint8Array(40 * 20 * 4);
    for (let y = 5; y < 15; y++) for (let x = 5; x < 35; x++) d.set([245, 158, 11, 255], (y * 40 + x) * 4);
    const l = cleanLogo(d, 40, 20);
    expect([l.width, l.height, l.cleaned, l.whitened]).toEqual([30, 10, false, false]);
  });
});

describe("logoSize", () => {
  it("gives every logo about the same weight as Meska's, within limits", () => {
    const wide = logoSize(300, 100);
    expect(wide.width * wide.height).toBeCloseTo(LOGO_AREA, -2);
    expect(logoSize(100, 100).height).toBeLessThanOrEqual(LOGO_MAX_H);
    expect(logoSize(2000, 100).width).toBe(LOGO_MAX_W);
  });
});

describe("certStage", () => {
  const base = { today: "2026-12-03", lastDate: "2026-12-10", names: 0, hasLogo: false, emailedAt: null };
  it("missing before the ready-by date, late after it", () => {
    expect(certStage(base)).toBe("missing");
    expect(certStage({ ...base, today: "2026-12-08" })).toBe("late");
    expect(certStage({ ...base, names: 5 })).toBe("missing");
  });
  it("ready when complete, emailed once sent", () => {
    expect(certStage({ ...base, names: 5, hasLogo: true })).toBe("ready");
    expect(certStage({ ...base, names: 5, hasLogo: true, emailedAt: "2026-12-05T07:00:00Z" })).toBe("emailed");
  });
  it("over and never sent", () => {
    expect(certStage({ ...base, today: "2026-12-11" })).toBe("not_sent");
    expect(certStage({ ...base, today: "2026-12-11", names: 3, hasLogo: true, emailedAt: "x" })).toBe("emailed");
  });
});

describe("newNames", () => {
  it("nothing before the first email", () => {
    expect(newNames(["Ali Hassan"], null, null)).toEqual([]);
  });
  it("names added since the latest email", () => {
    expect(newNames(["Ali Hassan", "Mona Adel", "Omar Saad"], ["Ali Hassan", "Mona Adel"], null)).toEqual(["Omar Saad"]);
  });
  it("after re-sending, the names that email added", () => {
    expect(newNames(["Ali Hassan", "Mona Adel", "Omar Saad"], ["Ali Hassan", "Mona Adel", "Omar Saad"], ["ali hassan", "Mona Adel"])).toEqual(["Omar Saad"]);
  });
  it("addedSince", () => {
    expect(addedSince(["A B", "C D"], ["A B"])).toEqual(["C D"]);
    expect(addedSince(["A B"], null)).toEqual([]);
  });
});

describe("clientRequestEmail", () => {
  const base = {
    contactName: "Mariam Hassan",
    client: "Schutz <School>",
    program: "AI for Educators",
    days: 2,
    lastDay: "Sunday, 6 December",
    deadline: "Wednesday, 2 December",
    askNames: true,
    askLogo: true,
  };
  it("thanks them, asks for both, with the white and regular logo, and a date", () => {
    const { subject, html } = clientRequestEmail(base);
    expect(subject).toBe("Schutz <School>: attendee list and logo for your certificates of completion");
    expect(html).toContain("Dear Mariam,");
    expect(html).toContain("Thank you for trusting Meska AI");
    expect(html).toContain("Schutz &lt;School&gt;");
    expect(html).toContain("<b>white logo</b>");
    expect(html).toContain("<b>regular (coloured) logo</b>");
    expect(html).toContain("by <b>Wednesday, 2 December</b>");
    expect(html).toContain("The Meska AI Team");
  });
  it("asks only for what's missing", () => {
    const { subject, html } = clientRequestEmail({ ...base, askNames: false, deadline: null });
    expect(subject).toContain(": logo for");
    expect(html).not.toContain("final list of attendees</b>");
    expect(html).toContain("as soon as you can");
  });
});

describe("handoffReminder", () => {
  const base = { lastDate: "2026-12-10", emailed: true, printed: false, delivered: false };
  it("asks to print 3 days before, and to hand over 2 days before", () => {
    expect(handoffReminder({ ...base, today: "2026-12-07" })).toBe("print");
    expect(handoffReminder({ ...base, today: "2026-12-08" })).toBe("deliver");
    expect(handoffReminder({ ...base, today: "2026-12-08", printed: true })).toBe("deliver");
  });
  it("stays quiet on other days, once ticked, or before the certificates were emailed", () => {
    expect(handoffReminder({ ...base, today: "2026-12-06" })).toBeNull();
    expect(handoffReminder({ ...base, today: "2026-12-09" })).toBeNull();
    expect(handoffReminder({ ...base, today: "2026-12-07", printed: true })).toBeNull();
    expect(handoffReminder({ ...base, today: "2026-12-08", delivered: true })).toBeNull();
    expect(handoffReminder({ ...base, today: "2026-12-07", emailed: false })).toBeNull();
  });
});
