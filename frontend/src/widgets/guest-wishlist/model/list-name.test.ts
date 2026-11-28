import { DEFAULT_WISHLIST_NAME } from "@swipeit/core/logic/wishlists";
import { describe, expect, it } from "vitest";

import { guestListTitle } from "./list-name";

describe("название вишлиста в шапке гостя (spec §4.7)", () => {
  it("с сервера — только если showName", () => {
    expect(
      guestListTitle({
        meta: {},
        list: { id: "wl_1", name: "День рождения", showName: true },
      }),
    ).toBe("День рождения");
    expect(
      guestListTitle({
        meta: {},
        list: { id: "wl_0", name: DEFAULT_WISHLIST_NAME, showName: false },
      }),
    ).toBeUndefined();
  });

  it("список с сервера важнее названия из снимка", () => {
    expect(
      guestListTitle({
        meta: { listName: "Старое" },
        list: { id: "wl_0", name: DEFAULT_WISHLIST_NAME, showName: false },
      }),
    ).toBeUndefined();
  });

  it("снимок ссылки — из meta.listName, старая ссылка — без названия", () => {
    expect(guestListTitle({ meta: { listName: "Новый год" } })).toBe(
      "Новый год",
    );
    expect(guestListTitle({ meta: {} })).toBeUndefined();
    expect(guestListTitle({ meta: { listName: "  " } })).toBeUndefined();
  });
});
