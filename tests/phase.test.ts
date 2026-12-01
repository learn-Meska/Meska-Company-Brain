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
    expect(canShadow({ active: true, phase: "shadowing", also_shadowing: false })).toBe(true);
    expect(canShadow({ active: true, phase: "contracting", also_shadowing: true })).toBe(true);
    expect(canShadow({ active: true, phase: "upskilling", also_shadowing: false })).toBe(false);
    expect(canShadow({ active: true, phase: "active", also_shadowing: false })).toBe(true);
    expect(canCofacilitate({ active: true, phase: "active", also_shadowing: false })).toBe(true);
    expect(canCofacilitate({ active: true, phase: "co_facilitating", also_shadowing: false })).toBe(true);
    expect(canCofacilitate({ active: true, phase: "shadowing", also_shadowing: true })).toBe(false);
    expect(canShadow({ active: false, phase: "shadowing", also_shadowing: true })).toBe(false);
  });
});
