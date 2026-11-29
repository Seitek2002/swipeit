import { DEFAULT_WISHLIST_NAME } from "@swipeit/core/logic/wishlists";
import { describe, expect, it } from "vitest";

import type { WishlistSummary } from "@/shared/api";

import {
  chosenSantaWishlistId,
  defaultSantaWishlistId,
  moreEmptyListsLabel,
  santaChoiceRows,
  santaListCaption,
  wishesInBudgetOf,
  withFirst,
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
const common = list("wl_common", DEFAULT_WISHLIST_NAME, { isDefault: true });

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

describe("пустые вишлисты свёрнуты (WL10)", () => {
  const filled = list("wl_ny", "Новый год", { activeCount: 4 });
  const empties = Array.from({ length: 7 }, (_, index) =>
    list(`wl_e${index}`, `Пустой ${index}`),
  );
  const defaultList = { ...common, activeCount: 5 };

  it("9 вишлистов, 2 непустых — строками два, остальные одной строкой", () => {
    const rows = santaChoiceRows([defaultList, filled, ...empties], "wl_ny");
    expect(rows.shown.map((entry) => entry.id)).toEqual(["wl_common", "wl_ny"]);
    expect(rows.hidden).toHaveLength(7);
    expect(moreEmptyListsLabel(rows.hidden.length)).toBe(
      "Ещё 7 пустых вишлистов",
    );
  });

  it("выбранный пустой и вишлист по умолчанию — всегда строкой", () => {
    const emptyDefault = { ...common, activeCount: 0 };
    const rows = santaChoiceRows([emptyDefault, filled, ...empties], "wl_e3");
    expect(rows.shown.map((entry) => entry.id)).toEqual([
      "wl_common",
      "wl_ny",
      "wl_e3",
    ]);
    expect(rows.hidden).toHaveLength(6);
  });

  it("одну пустую не сворачиваем; подписи по числу", () => {
    const one = santaChoiceRows(
      [defaultList, filled, ...empties.slice(0, 1)],
      "wl_ny",
    );
    expect(one.shown).toHaveLength(3);
    expect(one.hidden).toEqual([]);
    expect(moreEmptyListsLabel(2)).toBe("Ещё 2 пустых вишлиста");
    expect(moreEmptyListsLabel(21)).toBe("Ещё 21 пустой вишлист");
  });
});

describe("выбранный по умолчанию — первой строкой (T30, 3.15)", () => {
  const lists = [
    list("wl_main", "Мои желания", { isDefault: true, activeCount: 5 }),
    list("wl_bday", "День рождения", { activeCount: 2 }),
    list("wl_ny", "Новый год", { activeCount: 3 }),
  ];

  it("«Новый год» по умолчанию — первым, остальные по порядку", () => {
    const first = defaultSantaWishlistId(lists);
    expect(first).toBe("wl_ny");
    expect(withFirst(lists, first).map((item) => item.id)).toEqual([
      "wl_ny",
      "wl_main",
      "wl_bday",
    ]);
  });

  it("нет такого — порядок ряда", () => {
    expect(withFirst(lists, undefined).map((item) => item.id)).toEqual([
      "wl_main",
      "wl_bday",
      "wl_ny",
    ]);
    expect(withFirst(lists, "wl_gone")).toEqual(lists);
  });
});
