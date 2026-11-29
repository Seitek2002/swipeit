import { DEFAULT_WISHLIST_NAME } from "@swipeit/core/logic/wishlists";
import { describe, expect, it } from "vitest";

import { ApiError, WISHLIST_ERRORS } from "@/shared/api";

import {
  LIST_HINTS,
  createdToast,
  hintsFor,
  listErrorOf,
  listNameError,
  occasionForName,
} from "./list-form";

const lists = [
  { id: "wl_general", name: DEFAULT_WISHLIST_NAME },
  { id: "wl_ny", name: "Новый год" },
];

describe("listNameError: ошибка под полем названия", () => {
  it("пусто и одни пробелы — «Назови вишлист»", () => {
    expect(listNameError("", lists)).toBe("Назови вишлист");
    expect(listNameError("   ", lists)).toBe("Назови вишлист");
  });

  it("длиннее 40 — «Название — до 40 символов»", () => {
    expect(listNameError("я".repeat(41), lists)).toBe(
      "Название — до 40 символов",
    );
    expect(listNameError("я".repeat(40), lists)).toBeUndefined();
  });

  it("повтор без учёта регистра и пробелов по краям", () => {
    expect(listNameError("  новый ГОД ", lists)).toBe(
      WISHLIST_ERRORS.nameTaken,
    );
  });

  it("переименование: своё старое название можно", () => {
    expect(listNameError("НОВЫЙ ГОД", lists, "wl_ny")).toBeUndefined();
    expect(listNameError(" мои ЖЕЛАНИЯ ", lists, "wl_ny")).toBe(
      WISHLIST_ERRORS.nameTaken,
    );
  });

  it("свободное название — без ошибки", () => {
    expect(listNameError("Новоселье", lists)).toBeUndefined();
  });
});

describe("listErrorOf: ответ сервера", () => {
  it("VALIDATION (повтор, лимит) — под поле", () => {
    expect(
      listErrorOf(new ApiError(400, "VALIDATION", WISHLIST_ERRORS.limit), "x"),
    ).toEqual({ field: WISHLIST_ERRORS.limit });
  });

  it("другая ошибка API — тостом с её текстом", () => {
    expect(
      listErrorOf(
        new ApiError(403, "FORBIDDEN", WISHLIST_ERRORS.featureOff),
        "x",
      ),
    ).toEqual({ toast: WISHLIST_ERRORS.featureOff });
  });

  it("не ошибка API — тост по умолчанию", () => {
    expect(listErrorOf(new Error("boom"), "Не получилось")).toEqual({
      toast: "Не получилось",
    });
  });
});

describe("подсказки и повод (spec §4.1)", () => {
  it("уже созданные не предлагаем", () => {
    const names = hintsFor(lists).map((hint) => hint.name);
    expect(names).not.toContain("Новый год");
    expect(names).toHaveLength(LIST_HINTS.length - 1);
  });

  it("«Новый год» и «8 Марта» — с поводом", () => {
    expect(occasionForName("Новый год", { birthdayKnown: false })).toEqual({
      kind: "new_year",
    });
    expect(occasionForName(" 8 марта ", { birthdayKnown: false })).toEqual({
      kind: "march_8",
    });
  });

  it("«День рождения» — повод, только если дата в профиле есть", () => {
    expect(occasionForName("День рождения", { birthdayKnown: true })).toEqual({
      kind: "birthday",
    });
    expect(
      occasionForName("День рождения", { birthdayKnown: false }),
    ).toBeUndefined();
  });

  it("остальные и своё название — без повода", () => {
    expect(
      occasionForName("Новоселье", { birthdayKnown: true }),
    ).toBeUndefined();
    expect(
      occasionForName("Новый год на даче", { birthdayKnown: true }),
    ).toBeUndefined();
  });
});

describe("тост нового вишлиста (WM06)", () => {
  it("стал главным — говорим, что «Хочу» теперь туда", () => {
    expect(createdToast("Офис", true)).toBe(
      "Вишлист «Офис» готов — «Хочу» теперь попадают сюда",
    );
    expect(createdToast("Офис", false)).toBe("Вишлист «Офис» готов");
  });
});
