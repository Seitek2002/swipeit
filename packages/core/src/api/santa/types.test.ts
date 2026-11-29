import { describe, expect, it } from "vitest";

import { SantaBoughtInputSchema, boughtIdeaOf, withBoughtIdea } from "./types";

// «Я купил подарок» с идеей из письма (T32): только id каталога, не вместе
// с желанием; хранится, пока отметка — «Купил» без брони.
describe("POST /santa/:id/bought — идея из письма (T32)", () => {
  const parse = (body: unknown) => SantaBoughtInputSchema.safeParse(body);

  it("пустое тело — «Купил», как раньше", () => {
    expect(parse({}).data).toEqual({ bought: true });
  });

  it("идея — только id каталога, без свободного текста", () => {
    expect(parse({ ideaProductId: "p_0049" }).success).toBe(true);
    expect(parse({ ideaProductId: "Термокружка" }).success).toBe(false);
    expect(parse({ ideaProductId: "p_" }).success).toBe(false);
    expect(parse({ ideaProductId: `p_${"1".repeat(41)}` }).success).toBe(false);
    expect(parse({ ideaProductId: 49 }).success).toBe(false);
  });

  it("желание и идея вместе — нельзя", () => {
    const result = parse({ itemKey: "p_0001", ideaProductId: "p_0049" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["ideaProductId"]);
  });

  it("идея остаётся только при «Купил» без желания", () => {
    expect(boughtIdeaOf({ bought: true, ideaProductId: "p_0049" })).toBe(
      "p_0049",
    );
    expect(boughtIdeaOf({ bought: false, ideaProductId: "p_0049" })).toBe(null);
    expect(boughtIdeaOf({ bought: true, itemKey: "p_0001" })).toBeNull();
    expect(boughtIdeaOf({ bought: true })).toBeNull();
  });

  it("запись в игре: своя меняется, чужие остаются, пусто — без поля", () => {
    const ideas = withBoughtIdea(undefined, "u_a", "p_0049");
    expect(ideas).toEqual({ u_a: "p_0049" });
    const both = withBoughtIdea(ideas, "u_b", "p_0012");
    expect(both).toEqual({ u_a: "p_0049", u_b: "p_0012" });
    expect(withBoughtIdea(both, "u_a", null)).toEqual({ u_b: "p_0012" });
    expect(withBoughtIdea(ideas, "u_a", null)).toBeUndefined();
  });
});
