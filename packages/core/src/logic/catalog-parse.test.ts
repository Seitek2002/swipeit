import { describe, expect, it } from "vitest";

import { parseProducts } from "./catalog-parse";

const raw = (overrides: Record<string, unknown>) => ({
  id: "p_1",
  title: "Товар",
  description: "",
  category: "kids",
  interests: ["art"],
  audience: "all",
  priceMin: 900,
  priceMax: 900,
  images: [{ src: "/x.webp", alt: "" }],
  offers: [
    {
      marketplace: "ozon",
      url: "https://ozon.ru",
      price: 900,
      checkedAt: "2026-11-29",
    },
  ],
  popularity: 0.5,
  ...overrides,
});

// Поле kids (TECH_SPEC §5, бриф Товароведа §3 «Детские вещи»): необязательное,
// только true; нет поля — false.
describe("каталог: поле kids", () => {
  it("kids: true сохраняется, без поля — не детское", () => {
    const { items, dropped } = parseProducts([
      raw({ id: "p_kid", kids: true }),
      raw({ id: "p_all" }),
    ]);
    expect(dropped).toEqual([]);
    expect(items.find((p) => p.id === "p_kid")?.kids).toBe(true);
    expect(items.find((p) => p.id === "p_all")?.kids).toBeUndefined();
  });

  it("kids: false — то же, что нет поля: товар не битый", () => {
    const { items, dropped } = parseProducts([raw({ kids: false })]);
    expect(dropped).toEqual([]);
    expect(items[0]?.kids).toBeUndefined();
  });

  it("не true/false (строка, число) — запись битая, в dropped с полем", () => {
    const { items, dropped } = parseProducts([
      raw({ id: "p_str", kids: "yes" }),
      raw({ id: "p_num", kids: 1 }),
    ]);
    expect(items).toEqual([]);
    expect(dropped).toHaveLength(2);
    expect(dropped[0]).toMatch(/^p_str: kids/);
  });
});
