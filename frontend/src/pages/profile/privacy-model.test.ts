import { describe, expect, it } from "vitest";

import { privacyText } from "./privacy-model";

// «Что SwipeIt хранит» (auto-tasks-pm-4 S11).
describe("privacyText", () => {
  it("демо — строка про браузер и про вишлист в ссылке (Z06)", () => {
    expect(privacyText("local", { telegram: true })).toEqual({
      kind: "demo",
      text: "Это демо: всё хранится в этом браузере. Отправленный вишлист лежит в самой ссылке — его увидит любой, у кого она есть.",
    });
  });

  it("локальная сеть — про ноутбук и тоже про вишлист в ссылке", () => {
    const text = privacyText("lan", { telegram: false });
    if (text.kind !== "demo") throw new Error("ждали demo");
    expect(text.text).toContain("на ноутбуке");
    expect(text.text).toContain("лежит в самой ссылке");
  });

  it("remote без входа через Telegram — без пункта про Telegram", () => {
    const text = privacyText("remote", { telegram: false });
    if (text.kind !== "remote") throw new Error("ждали remote");
    expect(text.title).toBe("Что SwipeIt знает о тебе");
    expect(text.items).toHaveLength(6);
    expect(text.items.join(" ")).not.toContain("Telegram");
    expect(text.deleteNote).toBe(
      "Удалить всё можно в профиле: «Удалить профиль».",
    );
  });

  it("remote с NEXT_PUBLIC_TELEGRAM_CLIENT_ID — пункт про номер аккаунта", () => {
    const text = privacyText("remote", { telegram: true });
    if (text.kind !== "remote") throw new Error("ждали remote");
    expect(text.items.at(-1)).toBe(
      "Если войдёшь через Telegram — только номер аккаунта, без телефона и переписки.",
    );
  });

  it("несколько вишлистов (spec §5.6): строки про ссылку на один вишлист, профиль и Санту — только с флагом", () => {
    const lists = [
      "Вишлистов может быть несколько. По ссылке друг видит только тот, на который она ведёт.",
      "Друзья видят в твоём профиле вишлисты, где есть желания.",
      "Тайный Санта видит вишлист, выбранный тобой в игре.",
      "Тайный Санта и план по ссылке не делают вас друзьями: другие участники не видят твоих вишлистов.",
    ];
    const remote = privacyText("remote", {
      multiWishlists: true,
      telegram: false,
    });
    if (remote.kind !== "remote") throw new Error("ждали remote");
    // Сразу после строки о вишлисте.
    expect(remote.items.slice(2, 7)).toEqual([
      "Вишлист, заметки и фото своих желаний.",
      ...lists,
    ]);
    expect(remote.items).toHaveLength(10);
    for (const mode of ["local", "lan"] as const) {
      const demo = privacyText(mode, { multiWishlists: true, telegram: false });
      if (demo.kind !== "demo") throw new Error("ждали demo");
      expect(demo.items).toEqual(lists);
      expect(demo.text).toContain("лежит в самой ссылке");
    }
    // Флаг выключен — как раньше.
    const off = privacyText("local", {
      multiWishlists: false,
      telegram: false,
    });
    expect(off).not.toHaveProperty("items");
  });

  it("тексты без рода: ни «ввёл», ни «отметил», ни «отправил», ни «выбрал»", () => {
    const texts = [true, false].flatMap((multiWishlists) => [
      privacyText("remote", { multiWishlists, telegram: true }),
      privacyText("local", { multiWishlists, telegram: false }),
      privacyText("lan", { multiWishlists, telegram: false }),
    ]);
    expect(JSON.stringify(texts)).not.toMatch(/ввёл|отметил|отправил|выбрал/);
  });
});
