import {
  DEFAULT_WISHLIST_NAME,
  pickFriendWishlist,
} from "@swipeit/core/logic/wishlists";
import { describe, expect, it } from "vitest";

import type { FriendWishlistSummary } from "@/entities/wishlist";

import { ROUTES } from "@/shared/config";

import { friendChipOf, friendListHref, friendListsViewOf } from "./model";

const general: FriendWishlistSummary = {
  id: "wl_general",
  name: DEFAULT_WISHLIST_NAME,
  isDefault: true,
  activeCount: 7,
};
const birthday: FriendWishlistSummary = {
  id: "wl_bday",
  name: "День рождения",
  isDefault: false,
  activeCount: 3,
  occasion: { kind: "birthday", date: "2027-03-14" },
};
const newYear: FriendWishlistSummary = {
  id: "wl_ny",
  name: "Новый год",
  isDefault: false,
  activeCount: 5,
  occasion: { kind: "new_year", date: "2026-12-31" },
};

describe("какой вишлист друга открыт первым (§2.10)", () => {
  it("ближайшая дата повода — «Новый год» раньше дня рождения", () => {
    expect(
      pickFriendWishlist([general, birthday, newYear], "2026-11-28")?.id,
    ).toBe("wl_ny");
  });

  it("прошедшие даты не в счёт; без дат — «Общий»", () => {
    expect(pickFriendWishlist([general, newYear], "2027-01-02")?.id).toBe(
      "wl_general",
    );
  });

  it("без ?list= открыт openId сервера, запрос — без list", () => {
    const view = friendListsViewOf(
      { lists: [general, birthday, newYear], openId: "wl_ny" },
      null,
    );
    expect(view).toEqual({
      openId: "wl_ny",
      queryListId: undefined,
      stale: false,
      shown: true,
    });
  });

  it("?list= из видимых — он и открыт", () => {
    const view = friendListsViewOf(
      { lists: [general, birthday], openId: "wl_bday" },
      "wl_general",
    );
    expect(view.openId).toBe("wl_general");
    expect(view.queryListId).toBe("wl_general");
    expect(view.stale).toBe(false);
  });

  it("до ответа ряда ?list= берём из адреса", () => {
    expect(friendListsViewOf(undefined, "wl_bday")).toEqual({
      openId: "wl_bday",
      queryListId: "wl_bday",
      stale: false,
      shown: false,
    });
  });

  it("?list= удалённого или опустевшего вишлиста — по умолчанию", () => {
    const view = friendListsViewOf(
      { lists: [general, birthday], openId: "wl_bday" },
      "wl_gone",
    );
    expect(view.stale).toBe(true);
    expect(view.openId).toBe("wl_bday");
    expect(view.queryListId).toBeUndefined();
  });

  it("один видимый вишлист — ряда нет", () => {
    expect(
      friendListsViewOf({ lists: [general], openId: "wl_general" }, null).shown,
    ).toBe(false);
  });
});

describe("адрес вишлиста друга", () => {
  it("открытый по умолчанию — без ?list=, остальные — с ним", () => {
    expect(friendListHref("u_nurai", "wl_ny", "wl_ny")).toBe(
      ROUTES.FRIEND_PROFILE("u_nurai"),
    );
    expect(friendListHref("u_nurai", "wl_bday", "wl_ny")).toBe(
      `${ROUTES.FRIEND_PROFILE("u_nurai")}&list=wl_bday`,
    );
  });
});

describe("чипы вишлистов друга (WM01)", () => {
  it("«Мои желания» друга — «Все желания», остальные — своим названием", () => {
    expect([general, newYear].map((list) => friendChipOf(list).name)).toEqual([
      "Все желания",
      "Новый год",
    ]);
    expect(friendChipOf(general).label).toBe("Все желания, 7 желаний");
    expect(friendChipOf(newYear).label).toBe("Новый год, 5 желаний");
  });

  it("переименованный вишлист по умолчанию — своим названием", () => {
    expect(friendChipOf({ ...general, name: "Всё подряд" }).name).toBe(
      "Всё подряд",
    );
  });
});
