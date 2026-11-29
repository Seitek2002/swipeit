import { describe, expect, it } from "vitest";

import { santaBudgetToast, santaCollectOf, santaCollectToast } from "./model";

describe("плашка Санты: «Собрать» (auto-tasks-ux-8 OS03)", () => {
  it("тост называет вишлист и бюджет", () => {
    expect(santaCollectToast("День рождения", "2 000 сом")).toBe(
      "Теперь «Хочу» — в «День рождения», подарки до 2 000 сом",
    );
  });

  it("один вишлист — тост только про фильтр", () => {
    expect(santaBudgetToast("2 000 сом")).toBe(
      "Подарки до 2 000 сом — для Санты",
    );
  });
});

describe("«Собрать вишлист» из своей строки игры (auto-tasks-ux-9 OT01)", () => {
  const general = { id: "wl_general", isDefault: true, name: "Мои желания" };
  const birthday = { id: "wl_bd", isDefault: false, name: "День рождения" };
  const game = (wishlist?: { id: string; name: string } | null) => ({
    game: { budget: 2000 },
    me:
      wishlist === undefined
        ? { bought: false, envelope: "sealed" as const, ward: null }
        : { bought: false, envelope: "sealed" as const, ward: null, wishlist },
  });

  it("без вишлиста и с одним — только фильтр «до бюджета»", () => {
    expect(santaCollectOf(game(), [])).toEqual({ budget: 2000 });
    expect(santaCollectOf(game(), [general])).toEqual({ budget: 2000 });
  });

  it("два и больше — выбранный в игре вишлист и фильтр", () => {
    expect(santaCollectOf(game(birthday), [general, birthday])).toEqual({
      budget: 2000,
      list: { id: "wl_bd", name: "День рождения" },
    });
  });

  it("выбранный удалили или не выбран — «Общий», как у плашки", () => {
    const gone = { id: "wl_gone", name: "Старый" };
    expect(santaCollectOf(game(gone), [general, birthday]).list).toEqual({
      id: "wl_general",
      name: "Мои желания",
    });
    expect(santaCollectOf(game(null), [general, birthday]).list?.id).toBe(
      "wl_general",
    );
  });
});
