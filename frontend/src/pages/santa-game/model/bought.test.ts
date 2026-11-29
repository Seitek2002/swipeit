import { describe, expect, it } from "vitest";

import type { SantaView } from "@/entities/santa-game";

import {
  boughtSheetCopy,
  boughtStateOf,
  boughtToast,
  currentBought,
  currentIdea,
  needsDeferredBought,
  wardListEmpty,
  withPendingBought,
} from "./bought";

type Item = { key: string; reservedByMe?: boolean };

const item = (key: string, extra: Omit<Item, "key"> = {}): Item => ({
  key,
  ...extra,
});

const ward = (wishlist: Item[]) => ({ wishlist });

describe("«Что купил?» — текущий выбор и тосты (Y05)", () => {
  it("не отмечено — undefined, своя бронь — её ключ, без брони — «Другое»", () => {
    const list = ward([item("p_1"), item("p_2", { reservedByMe: true })]);
    expect(currentBought({ bought: false, ward: list })).toBeUndefined();
    expect(currentBought({ bought: true, ward: list })).toBe("p_2");
    expect(currentBought({ bought: true, ward: ward([item("p_1")]) })).toBe(
      null,
    );
    expect(currentBought(null)).toBeUndefined();
  });

  it("прежнее состояние для «Отменить»", () => {
    expect(boughtStateOf(undefined)).toEqual({ bought: false, itemKey: null });
    expect(boughtStateOf(null)).toEqual({ bought: true, itemKey: null });
    expect(boughtStateOf("p_2")).toEqual({ bought: true, itemKey: "p_2" });
  });

  it("тост называет покупку", () => {
    expect(boughtToast({ bought: true, itemKey: "p_2" }, "Колье")).toBe(
      "Отмечено: Колье",
    );
    expect(boughtToast({ bought: true, itemKey: null }, null)).toBe(
      "Отмечено: подарок куплен",
    );
    expect(boughtToast({ bought: false, itemKey: null }, null)).toBe(
      "Отметка снята",
    );
  });
});

// OS06: купил наушники, подопечный сменил вишлист (их там нет), снял
// отметку — запрос ждёт «Отменить», экран уже без покупки.
describe("снять отметку с покупки не из вишлиста (auto-tasks-ux-8 OS06)", () => {
  const items = [
    { key: "p_headphones", reservedByMe: true, outsideList: true },
    { key: "p_mug" },
  ];
  const view = {
    boughtCount: 2,
    me: { bought: true, envelope: "opened", ward: { wishlist: items } },
  } as unknown as SantaView;

  it("прежняя покупка не из вишлиста — смену шлём через 7 с, иначе сразу", () => {
    const before = { bought: true, itemKey: "p_headphones" };
    expect(needsDeferredBought(items, before)).toBe(true);
    expect(needsDeferredBought(items, { bought: true, itemKey: "p_mug" })).toBe(
      false,
    );
    expect(needsDeferredBought(items, { bought: true, itemKey: null })).toBe(
      false,
    );
    expect(needsDeferredBought(items, { bought: false, itemKey: null })).toBe(
      false,
    );
  });

  it("пока ждём — без отметки и «Твоей покупки», счётчик меньше", () => {
    const next = withPendingBought(view, { bought: false, itemKey: null });
    expect(next.me?.bought).toBe(false);
    expect(next.boughtCount).toBe(1);
    expect(next.me?.ward?.wishlist.map((item) => item.key)).toEqual(["p_mug"]);
    expect(currentBought(next.me)).toBeUndefined();
  });

  it("сменил на другое желание — бронь на нём, прежней покупки нет", () => {
    const next = withPendingBought(view, { bought: true, itemKey: "p_mug" });
    expect(next.boughtCount).toBe(2);
    expect(currentBought(next.me)).toBe("p_mug");
    expect(next.me?.ward?.wishlist).toHaveLength(1);
  });

  it("ничего не ждём — экран как есть", () => {
    expect(withPendingBought(view, null)).toBe(view);
  });
});

describe("пустой вишлист подопечного — «Что подаришь?» (T30, 3.15)", () => {
  it("пустой: вопрос без желания, «Другое» без «не из вишлиста»", () => {
    expect(boughtSheetCopy(true)).toEqual({
      title: "Что подаришь?",
      caption: null,
      other: "Другое",
    });
    expect(boughtSheetCopy(false).title).toBe("Какой подарок?");
    expect(boughtSheetCopy(false).other).toBe("Другое — не из вишлиста");
  });

  it("пустой — нет желаний, кроме купленного не из нового вишлиста", () => {
    expect(wardListEmpty([])).toBe(true);
    expect(wardListEmpty([{ outsideList: true }])).toBe(true);
    expect(wardListEmpty([{ outsideList: true }, {}])).toBe(false);
  });

  it("идея на сервере — «Другое»: отмечена, пока отметка «Другое»", () => {
    expect(currentIdea(null, "p_0012")).toBe("p_0012");
    expect(currentIdea(null, null)).toBeNull();
    expect(currentIdea(undefined, "p_0012")).toBeNull();
    expect(currentIdea("item_1", "p_0012")).toBeNull();
  });

  it("тост называет идею", () => {
    expect(boughtToast({ bought: true, itemKey: null }, "Термокружка")).toBe(
      "Отмечено: Термокружка",
    );
  });
});
