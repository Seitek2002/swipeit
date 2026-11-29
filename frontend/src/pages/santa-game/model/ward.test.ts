import { describe, expect, it } from "vitest";

import {
  boughtOutsideLine,
  emptyWardIdeasLine,
  listUpdatedCaption,
  splitWardItems,
  wardLetterLine,
} from "./ward";

const plain = (text: null | string) => text?.replace(/ /g, " ") ?? null;

describe("письмо после смены вишлиста подопечным (OR07)", () => {
  const inList = [
    { key: "a", overBudget: false },
    { key: "b", overBudget: true },
    { key: "c", overBudget: false },
  ];
  const bought = { key: "x", overBudget: false, outsideList: true };

  it("купленное в списке — обычная строка и в счёте", () => {
    const items = [...inList, { key: "d", overBudget: false }];
    expect(splitWardItems(items).boughtOutside).toEqual([]);
    expect(wardLetterLine(items)).toBe("Вишлист: 4 желания, 3 в бюджете");
  });

  it("купленное не в списке — сверху и без счёта", () => {
    const items = [...inList, bought];
    expect(splitWardItems(items)).toEqual({
      boughtOutside: [bought],
      list: inList,
    });
    expect(wardLetterLine(items)).toBe("Вишлист: 3 желания, 2 в бюджете");
    expect(boughtOutsideLine("Бизиборд-сумка")).toBe(
      "Твоя покупка: Бизиборд-сумка",
    );
  });

  it("вишлист обновлён — дата без названия; не менялся — ничего", () => {
    expect(plain(listUpdatedCaption("2026-12-06T09:00:00.000Z"))).toBe(
      "Вишлист обновлён 6 декабря",
    );
    expect(listUpdatedCaption(undefined)).toBeNull();
  });
});

describe("пустой вишлист подопечного (T30, 3.15)", () => {
  it("имя в именительном, бюджет — «до 2 000 сом»", () => {
    expect(plain(emptyWardIdeasLine("Тимур", 2000))).toBe(
      "Тимур: вишлист пока пустой. Вот что есть до 2 000 сом",
    );
  });
});
