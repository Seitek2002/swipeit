import { DEFAULT_WISHLIST_NAME } from "@swipeit/core/logic/wishlists";
import { describe, expect, it } from "vitest";

import type { WishlistItem, WishlistSummary } from "@/entities/wishlist";

import { PICK_TITLES, hasTwinIn, listCaption, pickRowsOf } from "./list-pick";

const list = (
  id: string,
  name: string,
  activeCount = 0,
  extra: Partial<WishlistSummary> = {},
): WishlistSummary => ({
  id,
  name,
  isDefault: false,
  activeCount,
  givenCount: 0,
  cover: [],
  ...extra,
});

const item = (id: string, extra: Partial<WishlistItem> = {}): WishlistItem => ({
  id,
  ownerId: "u_me",
  source: { kind: "product", productId: "p_0001" },
  priority: "normal",
  order: 0,
  status: "active",
  wishlistId: "wl_general",
  addedAt: "2026-11-01T10:00:00.000Z",
  ...extra,
});

const custom = (id: string, extra: Partial<WishlistItem> = {}) =>
  item(id, {
    source: { kind: "custom", custom: { title: "Плед" } },
    ...extra,
  });

const lists = [
  list("wl_general", DEFAULT_WISHLIST_NAME, 5, { isDefault: true }),
  list("wl_ny", "Новый год", 2),
  list("wl_home", "Для дома"),
];

describe("hasTwinIn: подарок уже есть в вишлисте", () => {
  it("тот же товар среди «Хочу» — есть", () => {
    expect(hasTwinIn(item("a"), [item("b", { wishlistId: "wl_ny" })])).toBe(
      true,
    );
  });

  it("подаренный двойник не в счёт", () => {
    expect(hasTwinIn(item("a"), [item("b", { status: "given" })])).toBe(false);
  });

  it("сама строка не в счёт", () => {
    expect(hasTwinIn(item("a"), [item("a")])).toBe(false);
  });

  it("своё желание — по originId: копия и исходное — один подарок", () => {
    expect(hasTwinIn(custom("c1"), [custom("c2", { originId: "c1" })])).toBe(
      true,
    );
    expect(
      hasTwinIn(custom("c2", { originId: "c1" }), [
        custom("c3", { originId: "c1" }),
      ]),
    ).toBe(true);
    expect(hasTwinIn(custom("c1"), [custom("c9")])).toBe(false);
  });
});

describe("pickRowsOf: строки шторки «Переместить в…» / «Скопировать в…»", () => {
  const itemsOf = (id: string) =>
    ({
      wl_ny: [item("ny1", { wishlistId: "wl_ny" })],
      wl_home: [],
    })[id];

  it("вишлиста, где желание лежит, в списке нет; порядок — как в ряду", () => {
    const rows = pickRowsOf({
      fromId: "wl_general",
      item: item("a"),
      itemsOf,
      lists,
      mode: "move",
    });
    expect(rows.map((row) => row.list.id)).toEqual(["wl_ny", "wl_home"]);
  });

  it("копия: где подарок уже есть — «Уже есть», строка неактивна", () => {
    const [ny, home] = pickRowsOf({
      fromId: "wl_general",
      item: item("a"),
      itemsOf,
      lists,
      mode: "copy",
    });
    expect(ny).toMatchObject({
      alreadyThere: true,
      caption: "Уже есть",
      disabled: true,
    });
    expect(home).toMatchObject({
      alreadyThere: false,
      caption: "Пока пусто",
      disabled: false,
    });
  });

  it("перемещение туда, где подарок есть, можно — сольём (§2.4)", () => {
    const [ny] = pickRowsOf({
      fromId: "wl_general",
      item: item("a"),
      itemsOf,
      lists,
      mode: "move",
    });
    expect(ny).toMatchObject({
      alreadyThere: true,
      caption: "Уже есть — оставим один",
      disabled: false,
    });
  });

  it("желания вишлиста ещё не пришли — «Уже есть» не пишем", () => {
    const [ny] = pickRowsOf({
      fromId: "wl_general",
      item: item("a"),
      itemsOf: () => undefined,
      lists,
      mode: "copy",
    });
    expect(ny).toMatchObject({
      alreadyThere: false,
      caption: "2 желания",
      disabled: false,
    });
  });

  it("один вишлист — строк нет: в шторке только «+ Новый вишлист»", () => {
    expect(
      pickRowsOf({
        fromId: "wl_general",
        item: item("a"),
        itemsOf,
        lists: lists.slice(0, 1),
        mode: "copy",
      }),
    ).toEqual([]);
  });
});

describe("подписи шторки выбора", () => {
  it("заголовок по действию", () => {
    expect(PICK_TITLES.move).toBe("Переместить в…");
    expect(PICK_TITLES.copy).toBe("Скопировать в…");
  });

  it("число желаний со склонением, пустой — «Пока пусто»", () => {
    expect(listCaption(0)).toBe("Пока пусто");
    expect(listCaption(1)).toBe("1 желание");
    expect(listCaption(5)).toBe("5 желаний");
    expect(listCaption(21)).toBe("21 желание");
  });
});
