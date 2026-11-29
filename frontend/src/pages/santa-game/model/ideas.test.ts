import { describe, expect, it } from "vitest";

import type { Product } from "@/entities/product";

import { needsSantaIdeas, santaIdeas } from "./ideas";

const product = (
  id: string,
  category: string,
  priceMin: number,
  audience: Product["audience"] = "all",
  kids?: true,
) =>
  ({
    id,
    category,
    priceMin,
    priceMax: priceMin,
    audience,
    ...(kids ? { kids } : {}),
  }) as unknown as Product;

describe("идеи для Санты (P05)", () => {
  it("до 6 штук, все не дороже бюджета, не больше двух из категории", () => {
    const feed = [
      product("a1", "tech", 900),
      product("a2", "tech", 1500),
      product("a3", "tech", 1200),
      product("b1", "beauty", 2500),
      product("b2", "beauty", 700),
      product("c1", "home", 1999),
      product("d1", "books", 600),
      product("e1", "games", 1800),
      product("f1", "kids", 500),
    ];
    const ideas = santaIdeas(feed, 2000, new Set());
    expect(ideas.map((p) => p.id)).toEqual([
      "a1",
      "a2",
      "b2",
      "c1",
      "d1",
      "e1",
    ]);
    expect(ideas.every((p) => p.priceMin <= 2000)).toBe(true);
  });

  it("детские вещи (kids) не предлагаем, место берёт следующий", () => {
    const ideas = santaIdeas(
      [
        product("k1", "kids", 500, "all", true),
        product("h1", "hobby", 900, "all", true),
        product("h2", "hobby", 1200),
        product("t1", "tech", 1500),
      ],
      2000,
      new Set(),
    );
    expect(ideas.map((p) => p.id)).toEqual(["h2", "t1"]);
  });

  it("то, что уже в вишлисте подопечного, не повторяем", () => {
    const ideas = santaIdeas(
      [product("a1", "tech", 900), product("a2", "home", 900)],
      2000,
      new Set(["a1"]),
    );
    expect(ideas.map((p) => p.id)).toEqual(["a2"]);
  });

  it("идеи нужны, пока в бюджете меньше трёх желаний", () => {
    expect(needsSantaIdeas(0)).toBe(true);
    expect(needsSantaIdeas(2)).toBe(true);
    expect(needsSantaIdeas(3)).toBe(false);
  });

  it("кому подарок (auto-tasks-ux-8 OS02): для него — без «для неё», и наоборот", () => {
    const feed = [
      product("shadows", "beauty", 900, "female"),
      product("old-spice", "beauty", 700, "male"),
      product("mug", "home", 500),
    ];
    const ids = (audience?: Product["audience"]) =>
      santaIdeas(feed, 2000, new Set(), audience).map((p) => p.id);
    expect(ids("male")).toEqual(["old-spice", "mug"]);
    expect(ids("female")).toEqual(["shadows", "mug"]);
    // Не знаем — только подарки для всех.
    expect(ids("all")).toEqual(["mug"]);
    expect(ids(undefined)).toEqual(["mug"]);
  });
});
