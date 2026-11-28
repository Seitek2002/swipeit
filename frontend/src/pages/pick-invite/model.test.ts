import { describe, expect, it } from "vitest";

import {
  answerShareText,
  countPicks,
  deckEndSendText,
  pickGoalText,
  pickProgress,
  progressText,
  startButtonText,
} from "./model";

describe("счётчик выбора по ссылке-фильтру", () => {
  it("свежий «Хочу» считается сразу, отмена — убирает, повтор с сервера не двоится", () => {
    expect(countPicks(["a", "b"], new Map())).toBe(2);
    // Третий «Хочу» ещё не дошёл до сервера.
    expect(countPicks(["a", "b"], new Map([["c", true]]))).toBe(3);
    // Дошёл — тот же товар не считается дважды.
    expect(countPicks(["a", "b", "c"], new Map([["c", true]]))).toBe(3);
    // «Вернуть» — сервер ещё не знает, а счётчик уже меньше.
    expect(countPicks(["a", "b", "c"], new Map([["c", false]]))).toBe(2);
  });

  it("без лимита — отправить после 3, колода не останавливается", () => {
    expect(pickProgress(2)).toMatchObject({ canSend: false, left: 1 });
    expect(pickProgress(3)).toMatchObject({ canSend: true, full: false });
    expect(pickProgress(40)).toMatchObject({ canSend: true, full: false });
  });

  it("лимит 3: отправить с первого «Хочу» (NG01), третий останавливает колоду", () => {
    expect(pickProgress(1, 3).canSend).toBe(true);
    expect(pickProgress(2, 3)).toMatchObject({ canSend: true, full: false });
    expect(pickProgress(3, 3)).toMatchObject({ canSend: true, full: true });
    // «Вернуть» одну — колода снова идёт.
    const overrides = new Map([["c", false]]);
    expect(pickProgress(countPicks(["a", "b", "c"], overrides), 3).full).toBe(
      false,
    );
  });

  it("лимит 5: стоп на 5; лимит 1 — отправить с первым", () => {
    expect(pickProgress(1, 5)).toMatchObject({ canSend: true, full: false });
    expect(pickProgress(5, 5).full).toBe(true);
    expect(pickProgress(1, 1)).toMatchObject({ canSend: true, full: true });
  });

  it("конец колоды без лимита: 1–2 «Хочу» — «Отправить выбор (N)»", () => {
    expect(deckEndSendText(pickProgress(1))).toBe("Отправить выбор (1)");
    expect(deckEndSendText(pickProgress(2))).toBe("Отправить выбор (2)");
    // Выбора нет — нечего отправлять; 3+ — кнопка уже под колодой.
    expect(deckEndSendText(pickProgress(0))).toBeNull();
    expect(deckEndSendText(pickProgress(3))).toBeNull();
    expect(deckEndSendText(pickProgress(1, 3))).toBeNull();
  });

  it("тексты: цель на приглашении и строка под колодой", () => {
    expect(pickGoalText()).toBe("Выбери хотя бы три подарка");
    expect(pickGoalText(1)).toBe("Выбери один подарок");
    expect(pickGoalText(3)).toBe("Выбери до 3 подарков");
    expect(pickGoalText(5)).toBe("Выбери до 5 подарков");
    expect(progressText(pickProgress(0, 5))).toBe("Выбери до 5 подарков");
    expect(progressText(pickProgress(0))).toBe("Выбери хотя бы три подарка");
    expect(progressText(pickProgress(2))).toBe(
      "Ещё 1 подарок — и можно отправить",
    );
  });

  it("предел 1 — в единственном числе (NG06)", () => {
    expect(startButtonText(1)).toBe("Выбрать подарок");
    expect(startButtonText(3)).toBe("Выбрать подарки");
    expect(startButtonText()).toBe("Выбрать подарки");
  });

  it("ссылка-ответ: текст для «Скопировать» и «Поделиться» (NG07)", () => {
    expect(answerShareText(3)).toBe("Вот что мне нравится — 3 подарка");
    expect(answerShareText(1)).toBe("Вот что мне нравится — 1 подарок");
  });
});
