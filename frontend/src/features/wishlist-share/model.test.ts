import { describe, expect, it } from "vitest";

import { DEFAULT_WISHLIST_NAME, type ImportantDateView } from "@/shared/api";

import {
  daysUntil,
  initialShareStep,
  knownOccasionFor,
  sentKey,
  sentReminder,
  sentSignatureOf,
  shareLabelName,
  shareListLabel,
  shareListName,
  shareMessageText,
  shareStepOf,
  stepAfterCalendar,
  whenOptions,
  wishlistSignature,
} from "./model";

// 20 декабря 2026, полдень по местному времени.
const NOW = new Date(2026, 11, 20, 12).getTime();

const anniversary: ImportantDateView = {
  id: "d_1",
  ownerId: "u_1",
  date: "06-02",
  preset: "anniversary",
  autoNumber: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  title: "Годовщина",
  nextDate: "2027-06-02",
} as ImportantDateView;

describe("шаги отправки вишлиста", () => {
  it("дни до даты переходят через Новый год, 29 февраля — 28-е", () => {
    expect(daysUntil("12-20", NOW)).toBe(0);
    expect(daysUntil("12-31", NOW)).toBe(11);
    expect(daysUntil("01-10", NOW)).toBe(21);
    // 2027 — невисокосный: 29 февраля → 28 февраля.
    expect(daysUntil("02-29", NOW)).toBe(daysUntil("02-28", NOW));
  });

  it("варианты — ближайшая дата первой, со своим днём рождения и датами", () => {
    const options = whenOptions({ birthday: "03-14" }, [anniversary], NOW);
    expect(options.map((option) => option.label)).toEqual([
      "Новый год, 31\u00a0декабря",
      "8 Марта",
      "Мой день рождения, 14\u00a0марта",
      "Годовщина, 2\u00a0июня",
    ]);
    expect(options[3]?.occasion).toEqual({ kind: "important", dateId: "d_1" });
  });

  it("без дня рождения его строки нет", () => {
    expect(
      whenOptions({}, [], NOW).some((option) => option.icon === "birthday"),
    ).toBe(false);
  });

  it("известная дата из календаря — повод без вопросов", () => {
    expect(knownOccasionFor("03-14", { birthday: "03-14" }, [])).toEqual({
      kind: "birthday",
    });
    expect(knownOccasionFor("06-02", {}, [anniversary])).toEqual({
      kind: "important",
      dateId: "d_1",
    });
    expect(knownOccasionFor("03-08", {}, [])).toEqual({ kind: "march_8" });
    expect(knownOccasionFor("07-07", {}, [])).toBeNull();
  });

  it("«Это твой день рождения?» — только пока день рождения неизвестен", () => {
    expect(stepAfterCalendar("07-07", {}, [])).toBe("is-birthday");
    expect(stepAfterCalendar("07-07", { birthday: "03-14" }, [])).toBe("what");
    expect(stepAfterCalendar("03-14", { birthday: "03-14" }, [])).toBe("send");
  });
});

describe("повод из напоминания до ответа сервера", () => {
  it("день рождения и значимая дата получают дату и готовый повод", async () => {
    const { displayOccasion } = await import("./model");
    expect(
      displayOccasion({ kind: "birthday" }, { birthday: "03-14" }, [], NOW),
    ).toEqual({ kind: "birthday", date: "2027-03-14" });
    expect(
      displayOccasion(
        { kind: "important", dateId: "d_1" },
        {},
        [anniversary],
        NOW,
      ),
    ).toEqual({
      kind: "important",
      dateId: "d_1",
      preset: "anniversary",
      date: "2027-06-02",
    });
  });
});

describe("напоминание после отправки (G06)", () => {
  const sentWith = [
    { id: "w_1", status: "active" as const },
    { id: "w_2", status: "active" as const },
    { id: "w_3", status: "given" as const },
  ];
  const sent = wishlistSignature(sentWith);

  it("с этого устройства не отправляли — карточка как раньше", () => {
    expect(
      sentReminder({ current: sent, sent: undefined, snapshotLinks: true }),
    ).toBe("default");
  });

  it("отправил и ничего не менял — карточки нет", () => {
    // Порядок желаний ссылку не портит.
    const reordered = wishlistSignature([...sentWith].reverse());
    expect(
      sentReminder({ current: reordered, sent, snapshotLinks: true }),
    ).toBe("hidden");
  });

  it("добавил желание — в демо карточка про устаревшую ссылку", () => {
    const current = wishlistSignature([
      ...sentWith,
      { id: "w_4", status: "active" },
    ]);
    expect(sentReminder({ current, sent, snapshotLinks: true })).toBe("stale");
  });

  it("удалил или перенёс в «Подарили» — тоже", () => {
    const removed = wishlistSignature(sentWith.slice(1));
    const given = wishlistSignature([
      { id: "w_1", status: "given" },
      { id: "w_2", status: "active" },
      { id: "w_3", status: "given" },
    ]);
    expect(sentReminder({ current: removed, sent, snapshotLinks: true })).toBe(
      "stale",
    );
    expect(sentReminder({ current: given, sent, snapshotLinks: true })).toBe(
      "stale",
    );
  });

  it("живая ссылка (remote) — изменения видны по ней, карточка как раньше", () => {
    const current = wishlistSignature([
      ...sentWith,
      { id: "w_4", status: "active" },
    ]);
    expect(sentReminder({ current, sent, snapshotLinks: false })).toBe(
      "default",
    );
  });
});

describe("отправка по вишлисту (spec-multi-wishlists §4.5)", () => {
  it("у вишлиста «Новый год» первым — Новый год, даже если ближе другая дата", () => {
    // 1 марта: до 8 Марта неделя, до Нового года — 10 месяцев.
    const march = new Date(2027, 2, 1, 12).getTime();
    expect(whenOptions(undefined, [], march)[0]?.key).toBe("march_8");
    expect(whenOptions(undefined, [], march, "Новый год")[0]?.key).toBe(
      "new_year",
    );
    expect(whenOptions(undefined, [], march, " новый ГОД ")[0]?.key).toBe(
      "new_year",
    );
    // Остальные — по-прежнему ближайшая первой.
    expect(
      whenOptions({ birthday: "03-14" }, [], march, "Новый год").map(
        (option) => option.key,
      ),
    ).toEqual(["new_year", "march_8", "birthday"]);
  });

  it("у вишлиста «8 Марта» первым — 8 Марта; другое название порядок не меняет", () => {
    expect(whenOptions(undefined, [], NOW, "8 Марта")[0]?.key).toBe("march_8");
    expect(
      whenOptions(undefined, [], NOW, "Для дома").map((option) => option.key),
    ).toEqual(whenOptions(undefined, [], NOW).map((option) => option.key));
  });

  it("повод из напоминания — сразу отправка", () => {
    expect(
      initialShareStep({
        fromReminder: true,
        hasOccasion: false,
        hasManyLists: false,
      }),
    ).toBe("send");
  });

  it("повод у вишлиста уже есть и вишлистов несколько — сразу отправка", () => {
    expect(
      initialShareStep({
        fromReminder: false,
        hasOccasion: true,
        hasManyLists: true,
      }),
    ).toBe("send");
    expect(
      initialShareStep({
        fromReminder: false,
        hasOccasion: false,
        hasManyLists: true,
      }),
    ).toBe("when");
  });

  it("с одним «Общим» — как раньше: с шага «К какому дню…»", () => {
    expect(
      initialShareStep({
        fromReminder: false,
        hasOccasion: true,
        hasManyLists: false,
      }),
    ).toBe("when");
  });

  it("после «Как тебя зовут?» вишлист с поводом — сразу отправка (WL06)", () => {
    const initial = {
      chosen: null,
      fromReminder: false,
      hasManyLists: true,
      hasOccasion: true,
    };
    expect(shareStepOf({ ...initial, needsName: true })).toBe("name");
    expect(shareStepOf({ ...initial, needsName: false })).toBe("send");
    // Повод пришёл позже открытия — шаг выбирается по нему.
    expect(
      shareStepOf({ ...initial, hasOccasion: false, needsName: false }),
    ).toBe("when");
    // Человек сам ушёл на шаг — он и остаётся.
    expect(
      shareStepOf({ ...initial, chosen: "calendar", needsName: false }),
    ).toBe("calendar");
  });

  it("текст для чата называет вишлист (WL11)", () => {
    expect(shareMessageText("Новоселье у Айбека", undefined, NOW)).toBe(
      "Мой вишлист «Новоселье у Айбека». Выбери, что подарить, — я не узнаю, кто что выбрал",
    );
    expect(
      shareMessageText(
        "Для дома",
        { kind: "new_year", date: "2026-12-31" },
        NOW,
      ),
    ).toBe(
      "Мой вишлист «Для дома» на Новый год, 31\u00a0декабря. Выбери, что подарить, — я не узнаю, кто что выбрал",
    );
    expect(shareMessageText(undefined, undefined, NOW)).toBe(
      "Мой вишлист. Выбери, что подарить, — я не узнаю, кто что выбрал",
    );
  });

  it("название совпало с поводом — повод не повторяем (NH04, WM04)", () => {
    expect(
      shareMessageText(
        "Новый год",
        { kind: "new_year", date: "2026-12-31" },
        NOW,
      ),
    ).toBe(
      "Мой вишлист «Новый год», 31\u00a0декабря. Выбери, что подарить, — я не узнаю, кто что выбрал",
    );
    // У 8 Марта дата уже в названии.
    expect(
      shareMessageText("8 Марта", { kind: "march_8", date: "2027-03-08" }, NOW),
    ).toBe(
      "Мой вишлист «8 Марта». Выбери, что подарить, — я не узнаю, кто что выбрал",
    );
    expect(
      shareMessageText(
        "Для дома",
        { kind: "march_8", date: "2027-03-08" },
        NOW,
      ),
    ).toBe(
      "Мой вишлист «Для дома» на 8 Марта. Выбери, что подарить, — я не узнаю, кто что выбрал",
    );
  });

  it("название на шаге 4 — не у непереименованного «Общего»", () => {
    expect(
      shareListName({ isDefault: true, name: DEFAULT_WISHLIST_NAME }),
    ).toBeUndefined();
    expect(shareListName({ isDefault: true, name: "Мой" })).toBe("Мой");
    expect(shareListName({ isDefault: false, name: "День рождения" })).toBe(
      "День рождения",
    );
    expect(shareListName(undefined)).toBeUndefined();
    expect(shareListLabel("День рождения")).toBe("Вишлист «День рождения»");
  });
});

describe("отметка отправки по вишлисту (G06, §4.5)", () => {
  const common = { id: "wl_common", isDefault: true };
  const birthday = { id: "wl_bd", isDefault: false };

  it("ключ — userId:wishlistId, без вишлиста — прежний userId", () => {
    expect(sentKey("u_1", birthday)).toBe("u_1:wl_bd");
    expect(sentKey("u_1")).toBe("u_1");
  });

  it("старое значение byUser[userId] читается как «Общий»", () => {
    const sent = { u_1: "p_1,p_2" };
    expect(sentSignatureOf(sent, "u_1", common)).toBe("p_1,p_2");
    expect(sentSignatureOf(sent, "u_1")).toBe("p_1,p_2");
    // Другой вишлист старую отправку «Общего» своей не считает.
    expect(sentSignatureOf(sent, "u_1", birthday)).toBeUndefined();
  });

  it("новая отправка «Общего» важнее старой, вишлисты не мешают друг другу", () => {
    const sent = {
      u_1: "old",
      "u_1:wl_common": "p_1",
      "u_1:wl_bd": "p_9",
      "u_2:wl_bd": "p_5",
    };
    expect(sentSignatureOf(sent, "u_1", common)).toBe("p_1");
    expect(sentSignatureOf(sent, "u_1", birthday)).toBe("p_9");
    expect(sentSignatureOf(sent, "u_2", common)).toBeUndefined();
  });

  it("отправили «День рождения» — напоминание над ним прячется, над «Общим» нет", () => {
    const sent = { "u_1:wl_bd": "p_9" };
    expect(
      sentReminder({
        current: "p_9",
        sent: sentSignatureOf(sent, "u_1", birthday),
        snapshotLinks: true,
      }),
    ).toBe("hidden");
    expect(
      sentReminder({
        current: "p_1",
        sent: sentSignatureOf(sent, "u_1", common),
        snapshotLinks: true,
      }),
    ).toBe("default");
  });
});

describe("строка над поводом при 2+ вишлистах (T30, 3.16)", () => {
  const main = { isDefault: true, name: DEFAULT_WISHLIST_NAME };

  it("главный «Мои желания» назван, когда вишлистов несколько", () => {
    expect(shareLabelName(main, true)).toBe(DEFAULT_WISHLIST_NAME);
    expect(shareListLabel(DEFAULT_WISHLIST_NAME)).toBe("Вишлист «Мои желания»");
    expect(shareLabelName({ isDefault: false, name: "8 Марта" }, true)).toBe(
      "8 Марта",
    );
  });

  it("один вишлист — строки у «Мои желания» нет, как раньше", () => {
    expect(shareLabelName(main, false)).toBeUndefined();
    expect(shareLabelName(undefined, true)).toBeUndefined();
  });

  it("открытка и чат по-прежнему без названия главного", () => {
    expect(shareListName(main)).toBeUndefined();
  });
});
