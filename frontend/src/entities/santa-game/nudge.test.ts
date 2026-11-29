import { DEFAULT_WISHLIST_NAME } from "@swipeit/core/logic/wishlists";
import { describe, expect, it } from "vitest";

import type { SantaSummary } from "@/shared/api";

import {
  memberWishlistStatus,
  santaNudgeHref,
  santaNudgeListId,
  santaWishesGap,
  santaWishesHint,
  santaWishlistNudge,
} from "./nudge";

const game = (
  id: string,
  budget: number,
  exchangeDate: string,
  wishlist?: { id: string; name: string } | null,
) =>
  ({
    game: {
      id,
      title: id,
      budget,
      exchangeDate,
      participantIds: ["me", "a", "b"],
    },
    me: wishlist === undefined ? null : { wishlist },
  }) as unknown as SantaSummary;

// Один вишлист: цены главного для всех игр.
const main = (prices: ReadonlyArray<null | number>) => ({
  pricesOf: () => prices,
});

describe("santaWishlistNudge (R06)", () => {
  it("нет игр — null", () => {
    expect(santaWishlistNudge([], "me", main([]))).toBeNull();
  });

  it("два желания в бюджете — подсказка; три — нет", () => {
    const office = game("Офис", 2000, "2026-12-25");
    expect(santaWishlistNudge([office], "me", main([500, 1500]))).toEqual({
      gameId: "Офис",
      title: "Офис",
      budget: 2000,
      gap: "few",
    });
    expect(
      santaWishlistNudge([office], "me", main([500, 1500, 2000])),
    ).toBeNull();
  });

  it("дороже бюджета и без цены не считаются", () => {
    const office = game("Офис", 2000, "2026-12-25");
    expect(
      santaWishlistNudge([office], "me", main([500, 1500, 2001, null])),
    ).not.toBeNull();
  });

  it("из двух игр — с ранней датой обмена; чужая игра не в счёт", () => {
    const later = game("Семья", 5000, "2026-12-31");
    const sooner = game("Офис", 2000, "2026-12-20");
    expect(santaWishlistNudge([later, sooner], "me", main([]))?.gameId).toBe(
      "Офис",
    );
    expect(santaWishlistNudge([later], "stranger", main([]))).toBeNull();
  });
});

describe("memberWishlistStatus (Z03, T28)", () => {
  it("вишлист есть, но в бюджете ничего, — мало; вишлиста нет — без вишлиста", () => {
    expect(memberWishlistStatus({ hasWishlist: true, wishesInBudget: 0 })).toBe(
      "few",
    );
    expect(
      memberWishlistStatus({ hasWishlist: false, wishesInBudget: 0 }),
    ).toBe("none");
    expect(memberWishlistStatus({ hasWishlist: false })).toBe("none");
    expect(memberWishlistStatus({ hasWishlist: true, wishesInBudget: 2 })).toBe(
      "few",
    );
    expect(memberWishlistStatus({ hasWishlist: true, wishesInBudget: 3 })).toBe(
      "ready",
    );
  });

  it("все желания дороже бюджета — подсказка Санты всё равно есть", () => {
    const office = game("Офис", 2000, "2026-12-25");
    expect(
      santaWishlistNudge([office], "me", main([2500, 3000, 4000, 5000, 9000]))
        ?.gameId,
    ).toBe("Офис");
  });
});

describe("подсказка Санты — по выбранному вишлисту (spec-multi-wishlists §2.9)", () => {
  const general = {
    id: "wl_general",
    isDefault: true,
    name: DEFAULT_WISHLIST_NAME,
  };
  const newYear = { id: "wl_ny", isDefault: false, name: "Новый год" };
  const lists = [general, newYear];
  const prices: Record<string, number[]> = {
    wl_general: [500, 1000, 1500, 1800, 1900],
    wl_ny: [700],
  };
  const pricesOf = (id: string | undefined) => prices[id ?? ""] ?? [];

  it("какой вишлист считать: выбранный, удалённый или не выбранный — «Общий», один — главный", () => {
    expect(
      santaNudgeListId(game("Офис", 2000, "2026-12-25", newYear), lists),
    ).toBe("wl_ny");
    expect(
      santaNudgeListId(
        game("Офис", 2000, "2026-12-25", { id: "wl_gone", name: "Старый" }),
        lists,
      ),
    ).toBe("wl_general");
    expect(
      santaNudgeListId(game("Офис", 2000, "2026-12-25", null), lists),
    ).toBe("wl_general");
    expect(
      santaNudgeListId(game("Офис", 2000, "2026-12-25", newYear), [general]),
    ).toBeUndefined();
  });

  it("в «Общем» пять, в выбранном «Новом годе» одно — подсказка есть и зовёт в «Новый год»", () => {
    const office = game("Офис", 2000, "2026-12-25", newYear);
    const nudge = santaWishlistNudge([office], "me", {
      activeId: "wl_general",
      lists,
      pricesOf,
    });
    expect(nudge).toEqual({
      gameId: "Офис",
      title: "Офис",
      budget: 2000,
      gap: "few",
      list: { id: "wl_ny", name: "Новый год" },
    });
    expect(nudge && santaNudgeHref(nudge)).toBe("/wishlist/?list=wl_ny");
  });

  it("выбранный — главный: «Хочу» летят в него, ссылки на вишлист нет", () => {
    const office = game("Офис", 2000, "2026-12-25", newYear);
    const nudge = santaWishlistNudge([office], "me", {
      activeId: "wl_ny",
      lists,
      pricesOf,
    });
    expect(nudge).not.toHaveProperty("list");
    expect(nudge && santaNudgeHref(nudge)).toBe("/wishlist/");
  });

  it("выбран «Общий» с пятью в бюджете — подсказки нет, хотя в главном одно", () => {
    const office = game("Офис", 2000, "2026-12-25", general);
    expect(
      santaWishlistNudge([office], "me", {
        activeId: "wl_ny",
        lists,
        pricesOf,
      }),
    ).toBeNull();
  });

  it("у каждой игры свой вишлист: первой — ранняя из тех, где мало", () => {
    const family = game("Семья", 5000, "2026-12-20", general);
    const office = game("Офис", 2000, "2026-12-27", newYear);
    expect(
      santaWishlistNudge([family, office], "me", {
        activeId: "wl_general",
        lists,
        pricesOf,
      })?.gameId,
    ).toBe("Офис");
  });

  it("OR01: ответ GET /santa с выбранным «Новым годом», 3 в бюджете — плашки нет", () => {
    // Карточка списка — как её отдают мок и сервер: me без подопечного, но
    // со своим выбранным вишлистом.
    const summary: SantaSummary = {
      game: {
        id: "sg_office",
        title: "Офис, Новый год",
        ownerId: "me",
        budget: 2000,
        exchangeDate: "2026-12-28",
        status: "gathering",
        participantIds: ["me", "a", "b"],
        invitedIds: [],
        exclusions: [],
        createdAt: "2026-11-28T06:00:00.000Z",
      },
      members: [],
      role: "owner",
      me: {
        envelope: "sealed",
        bought: false,
        ward: null,
        wishlist: { id: newYear.id, name: newYear.name },
      },
      boughtCount: 0,
      openedCount: 0,
      drawIssue: null,
      drawFailed: null,
    };
    const ready: Record<string, number[]> = {
      wl_general: [500],
      wl_ny: [500, 900, 1500],
    };
    expect(
      santaWishlistNudge([summary], "me", {
        activeId: "wl_general",
        lists,
        pricesOf: (id) => ready[id ?? ""] ?? [],
      }),
    ).toBeNull();
    // Без поля (старый ответ) считали бы «Общий» — и звали бы зря.
    const old = { ...summary, me: { ...summary.me, wishlist: undefined } };
    expect(
      santaWishlistNudge([old as SantaSummary], "me", {
        activeId: "wl_general",
        lists,
        pricesOf: (id) => ready[id ?? ""] ?? [],
      }),
    ).not.toBeNull();
  });
});

describe("чего не хватает вишлисту (WM03, auto-tasks-ux-9)", () => {
  it("пусто, мало в бюджете, всё дороже; готов — null", () => {
    expect(santaWishesGap({ hasWishlist: false, wishesInBudget: 0 })).toBe(
      "empty",
    );
    expect(santaWishesGap({ hasWishlist: true, wishesInBudget: 2 })).toBe(
      "few",
    );
    expect(santaWishesGap({ hasWishlist: true, wishesInBudget: 0 })).toBe(
      "over-budget",
    );
    expect(santaWishesGap({ hasWishlist: true, wishesInBudget: 3 })).toBeNull();
  });

  it("подсказка плашки знает состояние: для карточки списка игр", () => {
    const office = game("Офис", 2000, "2026-12-25");
    expect(santaWishlistNudge([office], "me", main([]))?.gap).toBe("empty");
    expect(santaWishlistNudge([office], "me", main([2500, 9000]))?.gap).toBe(
      "over-budget",
    );
  });

  it("тексты: короткий и полный", () => {
    const nbsp = (text: string) => text.replace(/ /g, " ");
    expect(nbsp(santaWishesHint("over-budget", 2000, { short: true }))).toBe(
      "В вишлисте ничего до 2 000 сом",
    );
    expect(nbsp(santaWishesHint("few", 2000))).toBe(
      "Мало желаний в бюджете 2 000 сом — добавь пару",
    );
    expect(santaWishesHint("empty", 2000)).toBe(
      "Собери вишлист, чтобы твоему Санте было проще",
    );
  });
});
