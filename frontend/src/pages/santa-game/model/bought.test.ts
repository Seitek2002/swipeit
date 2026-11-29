import { describe, expect, it } from "vitest";

import type { SantaView } from "@/entities/santa-game";

import {
  boughtSheetCopy,
  boughtStateOf,
  boughtToast,
  currentBought,
  currentIdea,
  needsDeferredBought,
  sameBought,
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
    expect(boughtStateOf(undefined)).toEqual({
      bought: false,
      itemKey: null,
      ideaId: null,
    });
    expect(boughtStateOf(null)).toEqual({
      bought: true,
      itemKey: null,
      ideaId: null,
    });
    expect(boughtStateOf("p_2")).toEqual({
      bought: true,
      itemKey: "p_2",
      ideaId: null,
    });
    // Идея — только при «Другое» (T32).
    expect(boughtStateOf(null, "p_0012")).toEqual({
      bought: true,
      itemKey: null,
      ideaId: "p_0012",
    });
    expect(boughtStateOf("p_2", "p_0012").ideaId).toBeNull();
    expect(boughtStateOf(undefined, "p_0012").ideaId).toBeNull();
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
    const next = withPendingBought(view, {
      bought: false,
      itemKey: null,
      ideaId: null,
    });
    expect(next.me?.bought).toBe(false);
    expect(next.boughtCount).toBe(1);
    expect(next.me?.ward?.wishlist.map((item) => item.key)).toEqual(["p_mug"]);
    expect(currentBought(next.me)).toBeUndefined();
  });

  it("сменил на другое желание — бронь на нём, прежней покупки нет", () => {
    const next = withPendingBought(view, {
      bought: true,
      itemKey: "p_mug",
      ideaId: null,
    });
    expect(next.boughtCount).toBe(2);
    expect(currentBought(next.me)).toBe("p_mug");
    expect(next.me?.ward?.wishlist).toHaveLength(1);
  });

  it("сменил на идею из письма — идея у меня, брони нет (T32)", () => {
    const next = withPendingBought(view, {
      bought: true,
      itemKey: null,
      ideaId: "p_0012",
    });
    expect(next.me?.ideaProductId).toBe("p_0012");
    expect(currentBought(next.me)).toBeNull();
    expect(currentIdea(next.me)).toBe("p_0012");
    const undone = withPendingBought(
      { ...view, me: next.me },
      { bought: false, itemKey: null, ideaId: null },
    );
    expect(undone.me).not.toHaveProperty("ideaProductId");
  });

  it("ничего не ждём — экран как есть", () => {
    expect(withPendingBought(view, null)).toBe(view);
  });
});

describe("«Что подаришь?» — желания, идеи и «Другое» (T30, 3.15; T32)", () => {
  it("идей нет — «Какой подарок?» и «Другое — не из вишлиста»", () => {
    const copy = boughtSheetCopy({ ideas: false, wishes: true });
    expect(copy.title).toBe("Какой подарок?");
    expect(copy.other).toBe("Другое — не из вишлиста");
    expect(copy.caption).toContain("друзья подопечного не купят");
  });

  it("пустой вишлист с идеями: вопрос без желания, «Другое»", () => {
    expect(boughtSheetCopy({ ideas: true, wishes: false })).toEqual({
      title: "Что подаришь?",
      caption: null,
      other: "Другое",
    });
  });

  it("мало желаний в бюджете и идеи: «Что подаришь?», подпись про желание", () => {
    const copy = boughtSheetCopy({ ideas: true, wishes: true });
    expect(copy.title).toBe("Что подаришь?");
    expect(copy.other).toBe("Другое");
    expect(copy.caption).toContain("Желание из вишлиста");
  });

  it("идея — с сервера, только при отметке «Купил»", () => {
    expect(currentIdea({ bought: true, ideaProductId: "p_0012" })).toBe(
      "p_0012",
    );
    expect(currentIdea({ bought: true })).toBeNull();
    expect(currentIdea({ bought: false, ideaProductId: "p_0012" })).toBeNull();
    expect(currentIdea(null)).toBeNull();
  });

  it("та же отметка — запрос не нужен; другая идея — нужен", () => {
    const idea = { bought: true, itemKey: null, ideaId: "p_0012" };
    expect(sameBought(idea, { ...idea })).toBe(true);
    expect(sameBought(idea, { ...idea, ideaId: "p_0013" })).toBe(false);
    expect(sameBought(idea, { ...idea, ideaId: null })).toBe(false);
    expect(sameBought(idea, { ...idea, bought: false })).toBe(false);
  });

  it("тост называет идею", () => {
    expect(boughtToast({ bought: true, itemKey: null }, "Термокружка")).toBe(
      "Отмечено: Термокружка",
    );
  });
});
