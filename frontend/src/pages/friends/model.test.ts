import { describe, expect, it } from "vitest";

import { DEFAULT_WISHLIST_NAME } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import {
  birthdayListLink,
  openedCaption,
  openedLinkLabel,
  reservationCaption,
  reservationWishlistHref,
} from "./model";

const owner = { id: "u_timur", name: "Тимур", avatarColor: "mint" as const };

describe("строка «Я дарю» ведёт к вишлисту (X03)", () => {
  it("бронь по ссылке — на сохранённую ссылку", () => {
    expect(
      reservationWishlistHref({
        owner,
        byLink: true,
        wishlistUrl: "/w/?d=abc",
      }),
    ).toBe("/w/?d=abc");
  });

  it("друг из списка — его профиль", () => {
    expect(reservationWishlistHref({ owner })).toBe(
      ROUTES.FRIEND_PROFILE("u_timur"),
    );
  });

  it("старая ссылка без пути — никуда", () => {
    expect(reservationWishlistHref({ owner, byLink: true })).toBeNull();
  });

  it("друг — профиль на вишлисте с подарком (spec-multi-wishlists §3.5)", () => {
    expect(reservationWishlistHref({ owner, wishlistId: "wl a&b" })).toBe(
      `${ROUTES.FRIEND_PROFILE("u_timur")}&list=wl%20a%26b`,
    );
    // Ссылка, которую человек открывал, — важнее профиля.
    expect(
      reservationWishlistHref({
        owner,
        wishlistId: "wl_bd",
        wishlistUrl: "/s/abc",
      }),
    ).toBe("/s/abc");
    // Не друг без пути — никуда, даже с id вишлиста ссылки.
    expect(
      reservationWishlistHref({ owner, byLink: true, wishlistId: "wl_bd" }),
    ).toBeNull();
  });
});

describe("подписи (X03)", () => {
  it("человек по ссылке подписан «по ссылке»", () => {
    expect(
      reservationCaption({
        ownerName: "Тимур",
        byLink: true,
        occasion: "на Новый год, 31 декабря",
        closed: false,
      }),
    ).toBe("Тимур · по ссылке · на Новый год, 31 декабря");
  });

  it("из какого вишлиста — с названием без склонения; у «Общего» названия нет", () => {
    expect(
      reservationCaption({
        ownerName: "Дана",
        listName: "День рождения",
        occasion: "на день рождения, 5 декабря",
        closed: false,
      }),
    ).toBe("Дана · из вишлиста «День рождения» · на день рождения, 5 декабря");
    expect(
      reservationCaption({ ownerName: "Дана", occasion: "", closed: false }),
    ).toBe("Дана");
  });

  it("друг без повода, уже подарено", () => {
    expect(
      reservationCaption({
        ownerName: "Азамат",
        occasion: "",
        closed: true,
      }),
    ).toBe("Азамат · уже подарено");
  });

  it("«Открывал по ссылке»: повод и «по ссылке»", () => {
    expect(openedCaption("на Новый год, 31 декабря")).toBe(
      "на Новый год, 31 декабря · по ссылке",
    );
    expect(openedCaption("")).toBe("по ссылке");
  });
});

describe("несколько вишлистов (spec-multi-wishlists L14)", () => {
  const general = {
    id: "wl_general",
    name: DEFAULT_WISHLIST_NAME,
    isDefault: true,
    activeCount: 4,
  };
  const birthday = {
    id: "wl_bday",
    name: "День рождения",
    isDefault: false,
    activeCount: 2,
    occasion: { kind: "birthday" as const, date: "2026-12-03" },
  };
  const newYear = {
    id: "wl_ny",
    name: "Новый год",
    isDefault: false,
    activeCount: 5,
    occasion: { kind: "new_year" as const, date: "2026-12-31" },
  };
  const profile = ROUTES.FRIEND_PROFILE("u_nurai");

  it("«Открывал по ссылке»: название вишлиста в «лапках»", () => {
    expect(openedLinkLabel({ listName: "День рождения" })).toBe(
      "Посмотреть вишлист «День рождения»",
    );
    expect(openedLinkLabel({})).toBe("Посмотреть вишлист");
  });

  it("«Открывал по ссылке»: удалённый вишлист — без повода", () => {
    expect(openedLinkLabel({ deleted: true, listName: "Новый год" })).toBe(
      "Этот вишлист удалили",
    );
    expect(openedCaption("на Новый год, 31 декабря", true)).toBe("по ссылке");
  });

  it("карточка дня рождения ведёт на вишлист к дню рождения", () => {
    expect(
      birthdayListLink("u_nurai", {
        lists: [general, birthday, newYear],
        openId: "wl_ny",
      }),
    ).toEqual({
      href: `${profile}&list=wl_bday`,
      listName: "День рождения",
    });
  });

  it("он и так открыт первым — без ?list=", () => {
    expect(
      birthdayListLink("u_nurai", {
        lists: [general, birthday],
        openId: "wl_bday",
      }),
    ).toEqual({ href: profile, listName: "День рождения" });
  });

  it("повод дня рождения у непереименованного «Общего» — без названия (WL03)", () => {
    const own = { ...general, occasion: birthday.occasion };
    expect(
      birthdayListLink("u_nurai", { lists: [own, newYear], openId: "wl_ny" }),
    ).toEqual({ href: `${profile}&list=wl_general` });
    expect(
      birthdayListLink("u_nurai", {
        lists: [{ ...own, name: "Мой ДР" }, newYear],
        openId: "wl_ny",
      }),
    ).toEqual({ href: `${profile}&list=wl_general`, listName: "Мой ДР" });
  });

  it("нет вишлиста к дню рождения, один вишлист или флаг выключен — профиль", () => {
    expect(
      birthdayListLink("u_nurai", {
        lists: [general, newYear],
        openId: "wl_ny",
      }),
    ).toEqual({ href: profile });
    expect(
      birthdayListLink("u_nurai", {
        lists: [{ ...general, occasion: birthday.occasion }],
        openId: "wl_general",
      }),
    ).toEqual({ href: profile });
    expect(birthdayListLink("u_nurai", undefined)).toEqual({ href: profile });
  });
});
