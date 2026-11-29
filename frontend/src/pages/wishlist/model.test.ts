import { describe, expect, it } from "vitest";

import { santaWishlistChoiceHref } from "@/entities/santa-game";
import type { WishlistSummary } from "@/entities/wishlist";

import { DEFAULT_WISHLIST_NAME, MAX_WISHLISTS } from "@/shared/api";
import { ROUTES } from "@/shared/config";

import {
  activatedToast,
  canPickListFor,
  deleteListDialog,
  emptyListText,
  keepNameTogether,
  listChipLabel,
  listDeletedToast,
  listHref,
  santaChangeAction,
  santaChangeHref,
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
  list("wl_general", DEFAULT_WISHLIST_NAME, { isDefault: true, ...extra });

describe("wishlistRowOf: когда виден ряд вишлистов (spec §4.1, В1)", () => {
  it("флаг выключен — ряда нет, экран как раньше", () => {
    const row = wishlistRowOf({ enabled: false, lists: [] }, 7);
    expect(row).toEqual({
      canCreate: false,
      createOnly: false,
      limitReached: false,
      shown: false,
    });
  });

  it("новичок без желаний — ни ряда, ни «+ Новый вишлист»", () => {
    const row = wishlistRowOf({ enabled: true, lists: [general()] }, 0);
    expect(row.shown).toBe(false);
    expect(row.createOnly).toBe(false);
  });

  it("один вишлист с желанием — только «+ Новый вишлист», без чипа и ⋮", () => {
    const row = wishlistRowOf(
      { enabled: true, lists: [general({ activeCount: 1 })] },
      1,
    );
    expect(row).toEqual({
      canCreate: false,
      createOnly: true,
      limitReached: false,
      shown: false,
    });
  });

  it("желание только в «Подарили» — «+ Новый вишлист» тоже есть", () => {
    expect(
      wishlistRowOf({ enabled: true, lists: [general({ givenCount: 1 })] }, 0)
        .createOnly,
    ).toBe(true);
  });

  it("два вишлиста — ряд, даже если оба пустые", () => {
    const row = wishlistRowOf(
      { enabled: true, lists: [general(), list("wl_b", "День рождения")] },
      0,
    );
    expect(row).toMatchObject({
      canCreate: true,
      createOnly: false,
      shown: true,
    });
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

  it("ряд ещё не пришёл — ничего нет", () => {
    expect(wishlistRowOf({ enabled: true, lists: [] }, 3)).toMatchObject({
      createOnly: false,
      shown: false,
    });
  });
});

describe("listChipLabel: чип для скринридера", () => {
  it("главный — с «сюда попадают „Хочу“»", () => {
    expect(
      listChipLabel(list("wl_b", "День рождения", { activeCount: 5 }), true),
    ).toBe("День рождения, 5 желаний, сюда попадают «Хочу»");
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

describe("deleteListDialog (spec §2.7, WL02, WL12, WM05)", () => {
  const base = {
    defaultName: DEFAULT_WISHLIST_NAME,
    given: 0,
    isMain: false,
    name: "День рождения",
    santaGames: [] as string[],
    sent: true,
    snapshotLinks: false,
    wishes: 12,
  };
  const lines = (input: Partial<typeof base>) =>
    deleteListDialog({ ...base, ...input }).description.split("\n");

  it("обычный — сколько и куда переедут, ссылка закроется", () => {
    expect(deleteListDialog(base)).toEqual({
      title: "Удалить вишлист «День\u00a0рождения»?",
      description: `12 желаний перенесём в «${DEFAULT_WISHLIST_NAME}».\nСсылка на этот вишлист перестанет работать.`,
    });
  });

  it("число — как на чипе, подаренные отдельно (WM05)", () => {
    expect(lines({ wishes: 3, given: 1 })[0]).toBe(
      `3 желания и 1 подаренное перенесём в «${DEFAULT_WISHLIST_NAME}».`,
    );
    expect(lines({ wishes: 0, given: 2 })[0]).toBe(
      `2 подаренных перенесём в «${DEFAULT_WISHLIST_NAME}».`,
    );
  });

  it("главный — куда теперь «Хочу», каждое следствие своей строкой", () => {
    expect(lines({ isMain: true })).toEqual([
      `12 желаний перенесём в «${DEFAULT_WISHLIST_NAME}».`,
      "«Хочу» будут попадать туда же.",
      "Ссылка на этот вишлист перестанет работать.",
    ]);
    // Пустой главный — название в строке про «Хочу».
    expect(lines({ isMain: true, wishes: 0 })[0]).toBe(
      `«Хочу» будут попадать в «${DEFAULT_WISHLIST_NAME}».`,
    );
  });

  it("выбран в Санте — что увидит Санта", () => {
    expect(lines({ santaGames: ["Офис НГ"] })).toContain(
      `Санта в игре «Офис НГ» будет видеть «${DEFAULT_WISHLIST_NAME}».`,
    );
  });

  it("главный и в двух играх — обе строки", () => {
    const { description } = deleteListDialog({
      ...base,
      isMain: true,
      santaGames: ["Офис НГ", "Семья"],
    });
    expect(description).toContain("«Хочу» будут попадать");
    expect(description).toContain(
      "Санта в играх «Офис НГ», «Семья» будет видеть",
    );
  });

  it("переименованный «Общий» — его название", () => {
    expect(
      deleteListDialog({ ...base, defaultName: "Всё подряд", wishes: 1 })
        .description,
    ).toBe(
      "1 желание перенесём в «Всё подряд».\nСсылка на этот вишлист перестанет работать.",
    );
  });

  it("пустой — только про ссылку", () => {
    expect(deleteListDialog({ ...base, wishes: 0 }).description).toBe(
      "Ссылка на этот вишлист перестанет работать.",
    );
  });

  it("не отправляли — о ссылке ни слова (WM05)", () => {
    expect(lines({ sent: false })).toEqual([
      `12 желаний перенесём в «${DEFAULT_WISHLIST_NAME}».`,
    ]);
    expect(
      deleteListDialog({ ...base, sent: false, snapshotLinks: true, wishes: 0 })
        .description,
    ).toBe("");
  });

  it("демо (ссылка — снимок): честно, что ссылка у друзей откроется", () => {
    expect(
      deleteListDialog({ ...base, snapshotLinks: true, wishes: 1 }).description,
    ).toBe(
      `1 желание перенесём в «${DEFAULT_WISHLIST_NAME}».\nВ демо ссылка хранит сам вишлист — у кого она уже есть, тот её откроет.`,
    );
  });
});

describe("listDeletedToast: один тост после удаления (WL02, WM02)", () => {
  const base = {
    defaultName: DEFAULT_WISHLIST_NAME,
    isMain: false,
    name: "Новый год",
    santaGames: [] as string[],
  };

  it("обычный", () => {
    expect(listDeletedToast(base)).toBe("Вишлист «Новый год» удалён");
  });

  it("главный", () => {
    expect(listDeletedToast({ ...base, isMain: true })).toBe(
      `Вишлист удалён. «Хочу» теперь попадают в «${DEFAULT_WISHLIST_NAME}»`,
    );
  });

  it("Санта", () => {
    expect(listDeletedToast({ ...base, santaGames: ["Офис НГ"] })).toBe(
      `Санта «Офис НГ» теперь видит «${DEFAULT_WISHLIST_NAME}»`,
    );
    expect(
      listDeletedToast({ ...base, santaGames: ["Офис НГ", "Семья"] }),
    ).toBe(`Санта в 2 играх теперь видит «${DEFAULT_WISHLIST_NAME}»`);
  });

  it("главный и Санта", () => {
    expect(
      listDeletedToast({ ...base, isMain: true, santaGames: ["Офис НГ"] }),
    ).toBe(`Санта «Офис НГ» видит «${DEFAULT_WISHLIST_NAME}», туда же «Хочу»`);
  });

  it("длинное название игры обрезается, конец фразы остаётся", () => {
    const text = listDeletedToast({
      ...base,
      isMain: true,
      santaGames: ["Новогодний обмен в бухгалтерии"],
    });
    expect(text).toBe(
      `Санта «Новогодний обмен…» видит «${DEFAULT_WISHLIST_NAME}», туда же «Хочу»`,
    );
    // Три строки по ~22 знака рядом с «Поменять» на 360 px (проверено).
    expect(text.length).toBeLessThanOrEqual(62);
  });
});

describe("тексты", () => {
  it("пустой вишлист: главный и не главный (WL13)", () => {
    expect(emptyListText(false).action).toBe("Свайпать в этот вишлист");
    expect(emptyListText(false).title).toBe(
      "Пока пусто. Пусть «Хочу» попадают сюда — и свайпай ленту. Или перенеси сюда желания: ⋮ у желания в другом вишлисте.",
    );
    expect(emptyListText(true).action).toBe("Смотреть подарки");
    expect(emptyListText(true).title).not.toContain("Пусть «Хочу»");
    for (const text of [emptyListText(true), emptyListText(false)]) {
      expect(text.title).not.toMatch(/главн/i);
    }
  });

  it("тост «сделать главным»", () => {
    expect(activatedToast("День рождения")).toBe(
      "Теперь «Хочу» попадают в «День рождения»",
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

  it("два и больше — первым «Перенести», всего три (по 64 px, WL14)", () => {
    expect(wishSwipeActions("active", true)).toEqual([
      { action: "move", label: "Перенести" },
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

describe("«Поменять» в тосте удаления (OR02)", () => {
  it("одна игра — её экран с выбором вишлиста, несколько — список игр, нет — без кнопки", () => {
    expect(santaChangeHref([{ id: "sg_1" }])).toBe(
      santaWishlistChoiceHref("sg_1"),
    );
    expect(santaChangeHref([{ id: "sg_1" }, { id: "sg_2" }])).toBe(
      ROUTES.SANTA,
    );
    expect(santaChangeHref([])).toBeNull();
  });

  it("после удаления остался один вишлист — без кнопки (WM07)", () => {
    const go = () => undefined;
    expect(santaChangeAction([{ id: "sg_1" }], 1, go)).toBeUndefined();
    expect(santaChangeAction([{ id: "sg_1" }], 2, go)?.label).toBe("Поменять");
    expect(santaChangeAction([], 3, go)).toBeUndefined();
  });
});

describe("неразрывный пробел в названии диалога удаления (T30, 3.17)", () => {
  it("короткое название не рвётся внутри «ёлочек»", () => {
    expect(
      deleteListDialog({
        defaultName: DEFAULT_WISHLIST_NAME,
        given: 0,
        isMain: false,
        name: "8 Марта",
        santaGames: [],
        sent: false,
        snapshotLinks: false,
        wishes: 0,
      }).title,
    ).toBe("Удалить вишлист «8\u00a0Марта»?");
    expect(keepNameTogether("Для дома")).toBe("Для\u00a0дома");
  });

  it("до 16 символов — одной строкой, длиннее — переносится как обычно", () => {
    expect(keepNameTogether("Подарки на НГ 26")).toBe(
      "Подарки\u00a0на\u00a0НГ\u00a026",
    );
    expect(keepNameTogether("Подарки на Новый год")).toBe(
      "Подарки на Новый год",
    );
  });
});

describe("«Переместить / Скопировать» в меню желания (T30, 3.8)", () => {
  it("один вишлист — пунктов нет", () => {
    expect(canPickListFor({ enabled: true, lists: [general()] })).toBe(false);
    expect(canPickListFor({ enabled: true, lists: [] })).toBe(false);
  });

  it("два и больше — есть; флаг выключен — нет", () => {
    const lists = [general(), list("wl_bd", "День рождения")];
    expect(canPickListFor({ enabled: true, lists })).toBe(true);
    expect(canPickListFor({ enabled: false, lists })).toBe(false);
  });
});
