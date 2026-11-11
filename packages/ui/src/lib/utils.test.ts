import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn", () => {
  it("une clases e ignora valores falsos", () => {
    expect(cn("px-2", false, undefined, "py-1")).toBe("px-2 py-1");
  });

  it("resuelve conflictos de Tailwind dejando la última clase", () => {
    expect(cn("px-2 bg-primary", "px-4")).toBe("bg-primary px-4");
  });
});
