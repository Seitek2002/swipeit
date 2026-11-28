import { describe, expect, it } from "vitest";

import { withRecent } from "./device";

describe("куда клали недавно (WL16)", () => {
  it("свежий — первым, без повторов, не больше 10", () => {
    expect(withRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(withRecent([], "a")).toEqual(["a"]);
    const many = Array.from({ length: 10 }, (_, index) => `l${index}`);
    expect(withRecent(many, "new")).toHaveLength(10);
    expect(withRecent(many, "new")[0]).toBe("new");
  });
});
