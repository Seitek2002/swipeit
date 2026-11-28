import { describe, expect, it } from "vitest";

import type { WishlistSummary } from "@/shared/api";

import {
  chosenSantaWishlistId,
  defaultSantaWishlistId,
  santaListCaption,
  wishesInBudgetOf,
} from "./wishlist-choice";

const list = (
  id: string,
  name: string,
  extra: Partial<WishlistSummary> = {},
): WishlistSummary => ({
  id,
  name,
  isDefault: false,
  activeCount: 0,
  cover: [],
  givenCount: 0,
  ...extra,
});

// Ряд GET /wishlists: «Общий» первым, дальше по созданию.
const common = list("wl_common", "Общий", { isDefault: true });

describe("вишлист для Санты по умолчанию (spec §2.9)", () => {
  it("с поводом «Новый год» — он, даже если название другое", () => {
    const lists = [
      common,
      list("wl_ny_name", "Новый год"),
      list("wl_office", "Офис", {
        occasion: { kind: "new_year", date: "2026-12-31" },
      }),
    ];
    expect(defaultSantaWishlistId(lists)).toBe("wl_office");
  });

  it("без повода — по названию «Новый год» (регистр и пробелы не важны), из двух — новее", () => {
    const lists = [
      common,
      list("wl_old", " новый ГОД "),
      list("wl_birthday", "День рождения"),
      list("wl_new", "Новый год"),
    ];
    expect(defaultSantaWishlistId(lists)).toBe("wl_new");
  });

  it("нет «Нового года» — «Общий»", () => {
    expect(
      defaultSantaWishlistId([common, list("wl_birthday", "День рождения")]),
    ).toBe("wl_common");
  });

  it("свой выбор — пока такой вишлист есть; удалили — снова по умолчанию", () => {
    const lists = [common, list("wl_ny", "Новый год"), list("wl_b", "ДР")];
    expect(chosenSantaWishlistId(lists, undefined)).toBe("wl_ny");
    expect(chosenSantaWishlistId(lists, "wl_b")).toBe("wl_b");
    expect(chosenSantaWishlistId(lists, "wl_gone")).toBe("wl_ny");
    expect(chosenSantaWishlistId([], undefined)).toBeUndefined();
  });
});

// formatPrice ставит неразрывные пробелы: «2 000 сом» не рвётся.
const plain = (text: string) => text.replace(/[  ]/g, " ");

describe("подпись строки выбора (§4.8)", () => {
  it("«5 желаний, 3 в бюджете 2 000 сом»", () => {
    expect(
      plain(santaListCaption({ activeCount: 5, inBudget: 3, budget: 2000 })),
    ).toBe("5 желаний, 3 в бюджете 2 000 сом");
    expect(
      plain(santaListCaption({ activeCount: 1, inBudget: 0, budget: 1000 })),
    ).toBe("1 желание, 0 в бюджете 1 000 сом");
  });

  it("цены ещё грузятся или бюджета нет — только число", () => {
    expect(
      santaListCaption({ activeCount: 2, inBudget: undefined, budget: 2000 }),
    ).toBe("2 желания");
    expect(
      santaListCaption({ activeCount: 2, inBudget: 1, budget: null }),
    ).toBe("2 желания");
  });

  it("пустой — «Пока пусто»", () => {
    expect(
      santaListCaption({ activeCount: 0, inBudget: 0, budget: 2000 }),
    ).toBe("Пока пусто");
  });
});

describe("желания в бюджете вишлиста", () => {
  const prices: Record<string, null | number | undefined> = {
    p_cheap: 900,
    p_dear: 5000,
    p_loading: undefined,
    p_removed: null,
  };
  const priceOf = (id: string) => prices[id];

  it("товар — по нижней цене, своё — по указанной (без нижней — по верхней), без цены — не в бюджете", () => {
    expect(
      wishesInBudgetOf(
        [
          { kind: "product", productId: "p_cheap" },
          { kind: "product", productId: "p_dear" },
          { kind: "product", productId: "p_removed" },
          { kind: "custom", custom: { priceMin: 1500 } },
          { kind: "custom", custom: { priceMax: 1800 } },
          { kind: "custom", custom: {} },
        ],
        2000,
        priceOf,
      ),
    ).toBe(3);
  });

  it("цена товара ещё не пришла — не считаем", () => {
    expect(
      wishesInBudgetOf(
        [
          { kind: "product", productId: "p_cheap" },
          { kind: "product", productId: "p_loading" },
        ],
        2000,
        priceOf,
      ),
    ).toBeUndefined();
    expect(wishesInBudgetOf([], 2000, priceOf)).toBe(0);
  });
});
