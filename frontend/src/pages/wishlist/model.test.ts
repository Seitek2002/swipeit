import { describe, expect, it } from "vitest";

import type { WishlistSummary } from "@/entities/wishlist";

import { MAX_WISHLISTS } from "@/shared/api";

import {
  activatedToast,
  deleteListDialog,
  emptyListText,
  listChipLabel,
  listHref,
  wishSwipeActions,
  wishlistRowOf,
} from "./model";

const list = (
  id: string,
  name: string,
  extra: Partial<WishlistSummary> = {},
): WishlistSummary => ({
  id,
  name,
  isDefault: false,
  activeCount: 0,
  givenCount: 0,
  cover: [],
  ...extra,
});

const general = (extra: Partial<WishlistSummary> = {}) =>
  list("wl_general", "Общий", { isDefault: true, ...extra });

describe("wishlistRowOf: когда виден ряд вишлистов (spec §4.1)", () => {
  it("флаг выключен — ряда нет, экран как раньше", () => {
    const row = wishlistRowOf({ enabled: false, lists: [] }, 7);
    expect(row).toEqual({
      canCreate: false,
      limitReached: false,
      shown: false,
      showTarget: false,
    });
  });

  it("новичок без желаний — ряда нет", () => {
    expect(wishlistRowOf({ enabled: true, lists: [general()] }, 0).shown).toBe(
      false,
    );
  });

  it("первое желание — «Общий» и «+ Новый вишлист», без строки «куда летят»", () => {
    const row = wishlistRowOf(
      { enabled: true, lists: [general({ activeCount: 1 })] },
      1,
    );
    expect(row).toEqual({
      canCreate: true,
      limitReached: false,
      shown: true,
      showTarget: false,
    });
  });

  it("желание только в «Подарили» — ряд тоже виден", () => {
    expect(
      wishlistRowOf({ enabled: true, lists: [general({ givenCount: 1 })] }, 0)
        .shown,
    ).toBe(true);
  });

  it("два вишлиста — ряд и «куда летят», даже если оба пустые", () => {
    const row = wishlistRowOf(
      { enabled: true, lists: [general(), list("wl_b", "День рождения")] },
      0,
    );
    expect(row.shown).toBe(true);
    expect(row.showTarget).toBe(true);
  });

  it("на лимите «+ Новый вишлист» нет — подпись в настройках", () => {
    const lists = [
      general({ activeCount: 2 }),
      ...Array.from({ length: MAX_WISHLISTS - 1 }, (_, index) =>
        list(`wl_${index}`, `Вишлист ${index}`),
      ),
    ];
    const row = wishlistRowOf({ enabled: true, lists }, 2);
    expect(row.canCreate).toBe(false);
    expect(row.limitReached).toBe(true);
  });

  it("ряд ещё не пришёл — ряда нет", () => {
    expect(wishlistRowOf({ enabled: true, lists: [] }, 3).shown).toBe(false);
  });
});

describe("listChipLabel: чип для скринридера", () => {
  it("главный — с «сюда попадают „Хочу“»", () => {
    expect(
      listChipLabel(list("wl_b", "День рождения", { activeCount: 5 }), true),
    ).toBe("День рождения, 5 желаний, сюда попадают „Хочу“");
  });

  it("не главный — название и число", () => {
    expect(
      listChipLabel(list("wl_b", "Новый год", { activeCount: 1 }), false),
    ).toBe("Новый год, 1 желание");
    expect(
      listChipLabel(list("wl_b", "Для дома", { activeCount: 3 }), false),
    ).toBe("Для дома, 3 желания");
  });
});

describe("listHref", () => {
  it("главный — без ?list=, остальные — с ним", () => {
    expect(listHref("wl_a", "wl_a")).toBe("/wishlist/");
    expect(listHref("wl_b", "wl_a")).toBe("/wishlist/?list=wl_b");
  });
});

describe("deleteListDialog (spec §2.7)", () => {
  it("с желаниями — сколько и куда переедут", () => {
    expect(deleteListDialog("День рождения", 12, "Общий")).toEqual({
      title: "Удалить вишлист „День рождения“?",
      description:
        "12 желаний перенесём в „Общий“. Ссылка на этот вишлист перестанет работать.",
    });
  });

  it("переименованный «Общий» — его название", () => {
    expect(deleteListDialog("Новый год", 1, "Всё подряд").description).toBe(
      "1 желание перенесём в „Всё подряд“. Ссылка на этот вишлист перестанет работать.",
    );
  });

  it("пустой — только про ссылку", () => {
    expect(deleteListDialog("Новоселье", 0, "Общий").description).toBe(
      "Ссылка на этот вишлист перестанет работать.",
    );
  });
});

describe("тексты", () => {
  it("пустой вишлист: главный и не главный", () => {
    expect(emptyListText(false).action).toBe("Свайпать в этот вишлист");
    expect(emptyListText(false).title).toContain("Отметь его главным");
    expect(emptyListText(true).action).toBe("Смотреть подарки");
    expect(emptyListText(true).title).not.toContain("Отметь его главным");
  });

  it("тост «сделать главным»", () => {
    expect(activatedToast("День рождения")).toBe(
      "Теперь „Хочу“ попадают в „День рождения“",
    );
  });
});

describe("wishSwipeActions: свайп-действия строки (spec §4.2)", () => {
  const actionsOf = (status: "active" | "given", hasMany: boolean) =>
    wishSwipeActions(status, hasMany).map((entry) => entry.action);

  it("один вишлист — как раньше: «Подарили», «Удалить»", () => {
    expect(wishSwipeActions("active", false)).toEqual([
      { action: "given", label: "Подарили" },
      { action: "delete", label: "Удалить", tone: "danger" },
    ]);
  });

  it("два и больше — первым «Переместить», всего три (216 px на 360)", () => {
    expect(wishSwipeActions("active", true)).toEqual([
      { action: "move", label: "Переместить" },
      { action: "given", label: "Подарили" },
      { action: "delete", label: "Удалить", tone: "danger" },
    ]);
  });

  it("«Копировать» в свайп не ставим", () => {
    expect(actionsOf("active", true)).not.toContain("copy");
  });

  it("«Подарили» — «Вернуть», «Удалить» при любом числе вишлистов", () => {
    expect(actionsOf("given", false)).toEqual(["restore", "delete"]);
    expect(actionsOf("given", true)).toEqual(["restore", "delete"]);
  });
});
