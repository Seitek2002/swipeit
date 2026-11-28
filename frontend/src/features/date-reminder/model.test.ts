import { describe, expect, it } from "vitest";

import { BIRTHDAY_REMINDER_LABEL } from "@/shared/config";

import { reminderText, reminderWhen, reminderWishlistId } from "./model";

describe("reminderWhen", () => {
  it("за день и в сам день — словами", () => {
    expect(reminderWhen(0)).toBe("Сегодня");
    expect(reminderWhen(1)).toBe("Завтра");
  });

  it("иначе — «Через N дней» с согласованием", () => {
    expect(reminderWhen(2)).toBe("Через 2 дня");
    expect(reminderWhen(5)).toBe("Через 5 дней");
    expect(reminderWhen(21)).toBe("Через 21 день");
    expect(reminderWhen(26)).toBe("Через 26 дней");
    expect(reminderWhen(30)).toBe("Через 30 дней");
  });
});

describe("reminderText", () => {
  it("день рождения — без даты", () => {
    const birthday = {
      kind: "birthday" as const,
      label: BIRTHDAY_REMINDER_LABEL,
      date: "2027-03-14",
    };
    expect(reminderText({ ...birthday, daysLeft: 26 })).toBe(
      "Через 26 дней твой день рождения",
    );
    expect(reminderText({ ...birthday, daysLeft: 1 })).toBe(
      "Завтра твой день рождения",
    );
    expect(reminderText({ ...birthday, daysLeft: 0 })).toBe(
      "Сегодня твой день рождения",
    );
  });

  it("значимая дата — название и дата", () => {
    const anniversary = {
      kind: "important" as const,
      label: "Годовщина",
      date: "2027-06-02",
    };
    expect(reminderText({ ...anniversary, daysLeft: 26 })).toBe(
      "Через 26 дней — Годовщина, 2\u00a0июня",
    );
    expect(reminderText({ ...anniversary, daysLeft: 1 })).toBe(
      "Завтра — Годовщина, 2\u00a0июня",
    );
    expect(reminderText({ ...anniversary, daysLeft: 0 })).toBe(
      "Сегодня — Годовщина, 2\u00a0июня",
    );
  });
});

describe("текст напоминания о Новом годе (P06)", () => {
  it("«До Нового года 30 дней», в сам день — «Сегодня Новый год»", () => {
    const base = {
      kind: "new_year" as const,
      label: "Новый год",
      date: "2026-12-31",
    };
    expect(reminderText({ ...base, daysLeft: 30 })).toBe(
      "До Нового года 30 дней",
    );
    expect(reminderText({ ...base, daysLeft: 1 })).toBe(
      "До Нового года 1 день",
    );
    expect(reminderText({ ...base, daysLeft: 0 })).toBe("Сегодня Новый год");
  });
});

describe("над каким вишлистом баннер (spec-multi-wishlists §4.6)", () => {
  const lists = [
    { id: "wl_common", occasion: { kind: "new_year" as const } },
    { id: "wl_bd", occasion: { kind: "birthday" as const } },
    { id: "wl_home" },
    {
      id: "wl_anniv",
      occasion: { kind: "important" as const, dateId: "d_1" },
    },
  ];

  it("над вишлистом с этим поводом", () => {
    expect(reminderWishlistId({ kind: "birthday" }, lists, "wl_home")).toBe(
      "wl_bd",
    );
    expect(reminderWishlistId({ kind: "new_year" }, lists, "wl_home")).toBe(
      "wl_common",
    );
    expect(
      reminderWishlistId(
        { kind: "important", dateId: "d_1" },
        lists,
        "wl_home",
      ),
    ).toBe("wl_anniv");
  });

  it("значимая дата — только та же дата; нет такого вишлиста — над главным", () => {
    expect(
      reminderWishlistId(
        { kind: "important", dateId: "d_2" },
        lists,
        "wl_home",
      ),
    ).toBe("wl_home");
    expect(reminderWishlistId({ kind: "birthday" }, [], "wl_home")).toBe(
      "wl_home",
    );
  });

  it("из нескольких с этим поводом — самый новый (последний в ряду)", () => {
    expect(
      reminderWishlistId(
        { kind: "birthday" },
        [...lists, { id: "wl_bd2", occasion: { kind: "birthday" } }],
        "wl_home",
      ),
    ).toBe("wl_bd2");
  });
});
