import { afterEach, describe, expect, it } from "vitest";

import { WISH_TARGET_CHANGED, type WishlistSummary } from "@/entities/wishlist";

import { type Transport, getTransport, setTransport } from "@/shared/api";

import {
  CARD_MENU_LISTS,
  activatedToast,
  addedToast,
  cardMenuOf,
  readySheetOf,
  restartDeckSwipes,
  sendDeckSwipe,
  targetPillLabel,
  tasteToastTiming,
  wishTargetNotice,
} from "./model";

const list = (id: string, name = id, activeCount = 1): WishlistSummary => ({
  id,
  name,
  isDefault: id === "general",
  activeCount,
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

  it("строками — куда клали недавно (WL16), «Общий» не главный — всегда", () => {
    const ids = ["general", "a", "b", "c", "d", "e", "f"];
    const menu = cardMenuOf(state(ids, "a"), false, ["f", "e", "d", "c"]);
    expect(menu.targets.map((item) => item.id)).toEqual([
      "f",
      "e",
      "d",
      "general",
    ]);
    expect(menu.more.map((item) => item.id)).toEqual(["b", "c"]);
  });

  it("пустые вишлисты — не строками, а за «В другой вишлист…»", () => {
    const menu = cardMenuOf(
      {
        activeId: "general",
        canCreate: true,
        enabled: true,
        lists: [list("general"), list("empty", "empty", 0), list("home")],
      },
      false,
    );
    expect(menu.targets.map((item) => item.id)).toEqual(["home"]);
    expect(menu.more.map((item) => item.id)).toEqual(["empty"]);
    expect(menu.shown).toBe(true);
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
  it("тост и подпись плашки — в «ёлочках»", () => {
    expect(addedToast("Для дома")).toBe("Добавлено в «Для дома»");
    expect(activatedToast("Для дома")).toBe(
      "Теперь «Хочу» попадают в «Для дома»",
    );
    expect(targetPillLabel("День рождения")).toBe(
      "«Хочу» попадают в вишлист «День рождения». Сменить",
    );
  });
});

describe("главный удалили — первый «Хочу» с тостом (WL02)", () => {
  it("тост есть и с одним оставшимся вишлистом", () => {
    expect(wishTargetNotice(WISH_TARGET_CHANGED, "general", false)).toEqual({
      seen: "general",
      show: true,
    });
  });
});

describe("шторка «Вишлист готов» (WL04)", () => {
  it("один вишлист — как раньше", () => {
    expect(
      readySheetOf({ hasMany: false, listCount: 5, wishCount: 5 }),
    ).toEqual({
      action: "Отправить вишлист",
      href: "/wishlist/?share=1",
      text: "5 желаний уже в списке. Отправь его тем, кто будет дарить: они увидят, что ты хочешь, и не повторятся.",
    });
  });

  it("несколько — называем, какой уйдёт", () => {
    expect(
      readySheetOf({
        hasMany: true,
        listCount: 4,
        listName: "Новый год",
        wishCount: 6,
      }),
    ).toMatchObject({
      action: "Отправить «Новый год»",
      href: "/wishlist/?share=1",
      text: expect.stringMatching(/^В «Новый год» уже 4 желания\. Отправь его/),
    });
  });

  it("главный пуст — выбрать, какой отправить, без шторки отправки", () => {
    expect(
      readySheetOf({
        hasMany: true,
        listCount: 0,
        listName: "Свадьба",
        wishCount: 6,
      }),
    ).toEqual({
      action: "Выбрать вишлист",
      href: "/wishlist/",
      text: "Вишлист готов: 6 желаний. Выбери, какой отправить.",
    });
  });
});

describe("тост вкуса и «Вишлист готов» (NG08)", () => {
  it("вкус сложился на пятом «Хочу» — после шторки", () => {
    expect(
      tasteToastTiming({
        sheetOpen: false,
        tasteJustFormed: true,
        unlocking: true,
      }),
    ).toBe("after-sheet");
  });

  it("шторка открыта — тоже после", () => {
    expect(
      tasteToastTiming({
        sheetOpen: true,
        tasteJustFormed: true,
        unlocking: false,
      }),
    ).toBe("after-sheet");
  });

  it("шторки нет — сразу; вкуса нет — ничего", () => {
    expect(
      tasteToastTiming({
        sheetOpen: false,
        tasteJustFormed: true,
        unlocking: false,
      }),
    ).toBe("now");
    expect(
      tasteToastTiming({
        sheetOpen: false,
        tasteJustFormed: false,
        unlocking: true,
      }),
    ).toBe("none");
  });
});

describe("тост вкуса не перебивает «Добавлено в «…»» (T30, 3.17)", () => {
  it("тост вишлиста на экране — тост вкуса после него", () => {
    expect(
      tasteToastTiming({
        listToastShowing: true,
        sheetOpen: false,
        tasteJustFormed: true,
        unlocking: false,
      }),
    ).toBe("after-toast");
  });

  it("шторка важнее: тост вкуса — после шторки; тост закрылся — сразу", () => {
    expect(
      tasteToastTiming({
        listToastShowing: true,
        sheetOpen: false,
        tasteJustFormed: true,
        unlocking: true,
      }),
    ).toBe("after-sheet");
    expect(
      tasteToastTiming({
        listToastShowing: false,
        sheetOpen: false,
        tasteJustFormed: true,
        unlocking: false,
      }),
    ).toBe("now");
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
  it("«Начать заново» — один запрос, выбор не трогает", async () => {
    const calls = record();
    await restartDeckSwipes({ kind: "self" });
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/swipes/restart",
        body: { context: { kind: "self" } },
      },
    ]);
  });

  it("«Выбрать заново» (NJ02): «Мимо» по каждому выбранному по порядку, потом рестарт", async () => {
    const calls = record();
    const context = { kind: "pick", requestId: "r1" } as const;
    await restartDeckSwipes(context, ["p_0001", "p_0002"]);
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/swipes",
        body: { productId: "p_0001", decision: "pass", context },
      },
      {
        method: "POST",
        path: "/swipes",
        body: { productId: "p_0002", decision: "pass", context },
      },
      { method: "POST", path: "/swipes/restart", body: { context } },
    ]);
  });

  it("«Мимо» не дошло — рестарта нет, ошибка наверх", async () => {
    const calls: string[] = [];
    setTransport({
      request: async (_method: string, path: string) => {
        calls.push(path);
        throw new Error("нет связи");
      },
    });
    await expect(
      restartDeckSwipes({ kind: "pick", requestId: "r1" }, ["p_0001"]),
    ).rejects.toThrow("нет связи");
    expect(calls).toEqual(["/swipes"]);
  });
});
