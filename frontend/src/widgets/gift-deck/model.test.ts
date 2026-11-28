import { afterEach, describe, expect, it } from "vitest";

import type { WishlistSummary } from "@/entities/wishlist";

import { type Transport, getTransport, setTransport } from "@/shared/api";

import {
  CARD_MENU_LISTS,
  addedToast,
  cardMenuOf,
  sendDeckSwipe,
  targetPillLabel,
  wishTargetNotice,
} from "./model";

const list = (id: string, name = id): WishlistSummary => ({
  id,
  name,
  isDefault: id === "general",
  activeCount: 0,
  givenCount: 0,
  cover: [],
});

const state = (
  ids: string[],
  activeId = ids[0],
  { enabled = true, canCreate = true } = {},
) => ({
  activeId,
  canCreate,
  enabled,
  lists: ids.map((id) => list(id)),
});

describe("меню ⋮ на карточке", () => {
  it("флаг выключен — меню нет, даже со ссылкой на магазин", () => {
    expect(cardMenuOf(state([], undefined, { enabled: false }), true)).toEqual({
      canCopy: false,
      canCreate: false,
      more: [],
      shown: false,
      targets: [],
    });
  });

  it("один вишлист — «В новый вишлист…» и ссылка, строк вишлистов нет", () => {
    const menu = cardMenuOf(state(["general"]), true);
    expect(menu.targets).toEqual([]);
    expect(menu.canCreate).toBe(true);
    expect(menu.canCopy).toBe(true);
    expect(menu.shown).toBe(true);
  });

  it("строки — все вишлисты, кроме главного", () => {
    const menu = cardMenuOf(state(["general", "home", "ny"], "home"), true);
    expect(menu.targets.map((item) => item.id)).toEqual(["general", "ny"]);
    expect(menu.more).toEqual([]);
  });

  it(`строками до ${CARD_MENU_LISTS}, остальные — за «В другой вишлист…»`, () => {
    const ids = ["general", "a", "b", "c", "d", "e", "f"];
    const menu = cardMenuOf(state(ids), false);
    expect(menu.targets.map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
    expect(menu.more.map((item) => item.id)).toEqual(["e", "f"]);
  });

  it("на лимите и без офферов — только строки вишлистов", () => {
    const menu = cardMenuOf(
      state(["general", "home"], "general", { canCreate: false }),
      false,
    );
    expect(menu.canCreate).toBe(false);
    expect(menu.canCopy).toBe(false);
    expect(menu.shown).toBe(true);
  });

  it("один вишлист на лимите без офферов — кнопки нет", () => {
    const menu = cardMenuOf(
      state(["general"], "general", { canCreate: false }),
      false,
    );
    expect(menu.shown).toBe(false);
  });
});

describe("тост первого «Хочу» после смены главного", () => {
  it("главный сменился — тост один раз", () => {
    const first = wishTargetNotice("general", "ny", true);
    expect(first).toEqual({ seen: "ny", show: true });
    expect(wishTargetNotice(first.seen, "ny", true)).toEqual({
      seen: "ny",
      show: false,
    });
  });

  it("с одним вишлистом тоста нет, главный запоминаем молча", () => {
    expect(wishTargetNotice(null, "general", false)).toEqual({
      seen: "general",
      show: false,
    });
    // Создали второй, не сделав его главным, — говорить нечего.
    expect(wishTargetNotice("general", "general", true).show).toBe(false);
  });

  it("на устройстве ещё ничего не видели, а вишлистов уже два — тост", () => {
    expect(wishTargetNotice(null, "ny", true).show).toBe(true);
  });

  it("главный ещё не пришёл — ничего не меняем", () => {
    expect(wishTargetNotice("general", undefined, true)).toEqual({
      seen: "general",
      show: false,
    });
  });
});

describe("тексты", () => {
  it("тост и подпись плашки", () => {
    expect(addedToast("Для дома")).toBe("Добавлено в „Для дома“");
    expect(targetPillLabel("День рождения")).toBe(
      "„Хочу“ попадают в вишлист „День рождения“. Сменить",
    );
  });
});

describe("свайп колоды на сервер", () => {
  const previous = getTransport();
  afterEach(() => setTransport(previous));

  const record = () => {
    const calls: Array<{ body: unknown; method: string; path: string }> = [];
    const transport: Transport = {
      request: async <T>(method: string, path: string, body?: unknown) => {
        calls.push({ method, path, body });
        return {
          shareJustUnlocked: false,
          shareUnlocked: false,
          tasteJustFormed: false,
          wishCount: 1,
        } as T;
      },
    };
    setTransport(transport);
    return calls;
  };

  it("«В „Для дома“» шлёт wishlistId и не трогает главный", async () => {
    const calls = record();
    await sendDeckSwipe({
      productId: "p_0001",
      decision: "like",
      context: { kind: "self" },
      wishlistId: "home",
    });
    // Один запрос — сам свайп: ни /activate, ни правки вишлиста.
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/swipes",
        body: {
          productId: "p_0001",
          decision: "like",
          context: { kind: "self" },
          variantChoice: undefined,
          wishlistId: "home",
        },
      },
    ]);
  });

  it("обычный «Хочу» — без wishlistId: в главный", async () => {
    const calls = record();
    await sendDeckSwipe({
      productId: "p_0001",
      decision: "like",
      context: { kind: "self" },
    });
    expect(calls[0]?.body).not.toHaveProperty("wishlistId");
  });

  it("у «Мимо» и в ссылке-фильтре вишлиста нет", async () => {
    const calls = record();
    await sendDeckSwipe({
      productId: "p_0001",
      decision: "pass",
      context: { kind: "self" },
      wishlistId: "home",
    });
    await sendDeckSwipe({
      productId: "p_0002",
      decision: "like",
      context: { kind: "pick", requestId: "r1" },
      wishlistId: "home",
    });
    expect(calls.map((call) => call.body)).not.toContainEqual(
      expect.objectContaining({ wishlistId: "home" }),
    );
  });
});
