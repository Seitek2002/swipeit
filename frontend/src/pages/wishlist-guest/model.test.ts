import { describe, expect, it } from "vitest";

import { ApiError } from "@/shared/api";

import {
  deletedWishlistAction,
  deletedWishlistMineText,
  guestNextStep,
  guestTabTitle,
  isDeletedWishlistError,
  showGuestTabTitle,
} from "./model";

describe("следующий шаг гостя после брони (P01)", () => {
  it("без профиля — собрать свой вишлист", () => {
    expect(guestNextStep({ hasProfile: false, shareUnlocked: false })).toBe(
      "collect",
    );
  });

  it("профиль, отправка ещё закрыта (меньше 5 «Хочу») — собрать", () => {
    expect(guestNextStep({ hasProfile: true, shareUnlocked: false })).toBe(
      "collect",
    );
  });

  it("отправка открыта — отправить свой в ответ", () => {
    expect(guestNextStep({ hasProfile: true, shareUnlocked: true })).toBe(
      "send",
    );
  });
});

describe("ссылка удалённого вишлиста (spec-multi-wishlists §5.2)", () => {
  it("NOT_FOUND с причиной WISHLIST_DELETED или тем же текстом — «удалили»", () => {
    expect(
      isDeletedWishlistError(
        new ApiError(
          404,
          "NOT_FOUND",
          "Этот вишлист удалили",
          undefined,
          "WISHLIST_DELETED",
        ),
      ),
    ).toBe(true);
    expect(
      isDeletedWishlistError(
        new ApiError(404, "NOT_FOUND", "Этот вишлист удалили"),
      ),
    ).toBe(true);
  });

  it("закрытая ссылка и другие ошибки — не «удалили»", () => {
    expect(
      isDeletedWishlistError(
        new ApiError(404, "NOT_FOUND", "Ссылка больше не работает"),
      ),
    ).toBe(false);
    expect(isDeletedWishlistError(new Error("сбой"))).toBe(false);
    expect(isDeletedWishlistError(null)).toBe(false);
  });

  it("другу — его профиль с именем в родительном падеже", () => {
    expect(
      deletedWishlistAction({
        owner: { name: "Дана", userId: "u_dana" },
        friendIds: ["u_dana"],
      }),
    ).toEqual({
      href: "/friends/profile/?id=u_dana",
      label: "Открыть профиль Даны",
    });
  });

  it("имя на согласную не склоняем — «Открыть профиль: Эрлан» (NG02, NH02)", () => {
    expect(
      deletedWishlistAction({
        owner: { name: "Эрлан", userId: "u_erlan" },
        friendIds: ["u_erlan"],
      }).label,
    ).toBe("Открыть профиль: Эрлан");
  });

  it("владелец по ссылке своего удалённого вишлиста — «Открыть мой вишлист» (NG04)", () => {
    expect(
      deletedWishlistAction({
        owner: { name: "Дана", userId: "u_dana" },
        friendIds: [],
        myId: "u_dana",
      }),
    ).toEqual({ href: "/wishlist/", label: "Открыть мой вишлист", mine: true });
    expect(deletedWishlistMineText("Мои желания")).toBe(
      "Желания из него — в «Мои желания»",
    );
  });

  it("не другу, без владельца или без имени — «Собрать свой вишлист»", () => {
    const collect = { href: "/gifts/", label: "Собрать свой вишлист" };
    expect(
      deletedWishlistAction({
        owner: { name: "Дана", userId: "u_dana" },
        friendIds: [],
      }),
    ).toEqual(collect);
    expect(deletedWishlistAction({ friendIds: ["u_dana"] })).toEqual(collect);
    expect(
      deletedWishlistAction({
        owner: { name: " ", userId: "u_dana" },
        friendIds: ["u_dana"],
      }),
    ).toEqual(collect);
  });
});

describe("вкладка гостя (NH06)", () => {
  it("имя без падежа по полу, с названием вишлиста — через запятую", () => {
    expect(guestTabTitle("Тимур")).toBe("Вишлист: Тимур — SwipeIt");
    expect(guestTabTitle("Дана")).toBe("Вишлист Даны — SwipeIt");
    expect(guestTabTitle("Тимур", "Новый год")).toBe(
      "Вишлист: Тимур, «Новый год» — SwipeIt",
    );
    expect(guestTabTitle(" ", " ")).toBe("Вишлист — SwipeIt");
  });

  // Порядок эффектов React: колода ссылки (LongLinkGuest) ставит заголовок
  // первой, вишлист внутри неё — вторым, и его «прежний» — уже гостевой. При
  // уходе на /gifts/ родитель чистится раньше ребёнка (ux-9 NJ01).
  it("уход со страницы — снова «SwipeIt», даже из вложенных заголовков", () => {
    const page = { title: "SwipeIt" };
    const title = guestTabTitle("Тимур");
    const outer = showGuestTabTitle(page, title);
    const inner = showGuestTabTitle(page, title);
    expect(page.title).toBe("Вишлист: Тимур — SwipeIt");
    outer();
    inner();
    expect(page.title).toBe("SwipeIt");
  });

  it("«Назад» на /w/ — заголовок гостя снова, уход — снова «SwipeIt»", () => {
    const page = { title: "SwipeIt" };
    showGuestTabTitle(page, guestTabTitle("Тимур"))();
    const again = showGuestTabTitle(page, guestTabTitle("Тимур"));
    expect(page.title).toBe("Вишлист: Тимур — SwipeIt");
    again();
    expect(page.title).toBe("SwipeIt");
  });

  it("другая ссылка в той же вкладке — свой заголовок, а не прошлый", () => {
    const page = { title: "SwipeIt" };
    const timur = showGuestTabTitle(page, guestTabTitle("Тимур"));
    // Смена title в эффекте: сначала очистка старого, потом новый.
    timur();
    showGuestTabTitle(page, guestTabTitle("Тимур", "Новый год"));
    expect(page.title).toBe("Вишлист: Тимур, «Новый год» — SwipeIt");
  });
});
