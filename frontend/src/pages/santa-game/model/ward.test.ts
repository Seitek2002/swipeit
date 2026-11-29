import { describe, expect, it } from "vitest";

import {
  boughtOutsideLine,
  emptyWardIdeasLine,
  listUpdatedCaption,
  splitWardItems,
  wardIdeasRule,
  wardLetterLine,
  wardProductIds,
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

// T32: идеи в шторке «Что подаришь?» — по тому же правилу, что в письме.
describe("идеи в письме и в шторке покупки — одно правило (P05, T32)", () => {
  const none: ReadonlySet<string> = new Set();
  const wish = (key: string, overBudget = false, outsideList = false) => ({
    key,
    productId: key,
    overBudget,
    ...(outsideList ? { outsideList: true } : {}),
  });

  it("одно желание в бюджете — идеи нужны, само желание из идей исключено", () => {
    const rule = wardIdeasRule([wish("p_1"), wish("p_2", true)], none);
    expect(rule.show).toBe(true);
    expect([...rule.exclude].sort()).toEqual(["p_1", "p_2"]);
    expect(rule.list).toHaveLength(2);
  });

  it("три в бюджете — идей нет", () => {
    expect(
      wardIdeasRule([wish("p_1"), wish("p_2"), wish("p_3")], none).show,
    ).toBe(false);
  });

  it("купленное не из нового вишлиста и убранное из каталога не считаются", () => {
    const items = [wish("p_1"), wish("p_2"), wish("p_3", false, true)];
    expect(wardIdeasRule(items, none).show).toBe(true);
    const removed = new Set(["p_2"]);
    const rule = wardIdeasRule(
      [wish("p_1"), wish("p_2"), wish("p_4")],
      removed,
    );
    expect(rule.show).toBe(true);
    expect(rule.exclude.has("p_2")).toBe(false);
  });

  it("пустой вишлист — идеи и пустой список", () => {
    const rule = wardIdeasRule([wish("p_9", false, true)], none);
    expect(rule.show).toBe(true);
    expect(rule.list).toEqual([]);
  });

  it("товары для проверки «убран из каталога» — без купленного не из вишлиста", () => {
    expect(
      wardProductIds([
        { productId: "p_1" },
        { productId: "p_2", outsideList: true },
        {},
      ]),
    ).toEqual(["p_1"]);
  });
});
