import { describe, expect, it } from "vitest";
import { canCofacilitate, canShadow, isPhase, phaseAround, PHASES } from "@/lib/phase";

describe("trainer phases", () => {
  it("starts at Contracting and ends at Active", () => {
    expect(PHASES.map((p) => p.key)).toEqual(["contracting", "upskilling", "shadowing", "co_facilitating", "active"]);
    expect(phaseAround("contracting")).toEqual({ prev: null, next: "upskilling" });
    expect(phaseAround("shadowing")).toEqual({ prev: "upskilling", next: "co_facilitating" });
    expect(phaseAround("active")).toEqual({ prev: "co_facilitating", next: null });
    expect(isPhase("screening")).toBe(false);
  });
  it("says who can shadow", () => {
    expect(canShadow({ active: true, phase: "shadowing" })).toBe(true);
    expect(canShadow({ active: true, phase: "contracting" })).toBe(true);
    expect(canShadow({ active: true, phase: "upskilling" })).toBe(true);
    expect(canShadow({ active: true, phase: "active" })).toBe(true);
    expect(canCofacilitate({ active: true, phase: "active" })).toBe(true);
    expect(canCofacilitate({ active: true, phase: "co_facilitating" })).toBe(true);
    expect(canCofacilitate({ active: true, phase: "shadowing" })).toBe(true);
    expect(canCofacilitate({ active: true, phase: "contracting" })).toBe(true);
    expect(canCofacilitate({ active: false, phase: "active" })).toBe(false);
    expect(canShadow({ active: false, phase: "shadowing" })).toBe(false);
  });
});
