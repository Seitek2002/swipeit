import { describe, expect, it } from "vitest";

import {
  PICK_LIMIT_MAX,
  fitsPickLimit,
  minPicksFor,
  pickAnswerProblem,
  pickLimitLabel,
  upToGifts,
} from "./limit";

describe("«Сколько можно выбрать»", () => {
  it("без лимита — кнопка под колодой после 3, выбирать сколько угодно", () => {
    expect(minPicksFor()).toBe(3);
    expect(fitsPickLimit(PICK_LIMIT_MAX + 5)).toBe(true);
  });

  it("лимит — сверху (NG01): отправить можно с одним, больше лимита — нет", () => {
    expect(fitsPickLimit(3, 3)).toBe(true);
    expect(fitsPickLimit(4, 3)).toBe(false);
    expect(minPicksFor(3)).toBe(1);
    expect(minPicksFor(5)).toBe(1);
    expect(minPicksFor(1)).toBe(1);
  });

  it("ответ друга: от 1 до предела — и без предела тоже с одного", () => {
    expect(pickAnswerProblem(0)).toBe("Сначала выбери хотя бы один подарок");
    expect(pickAnswerProblem(1)).toBeUndefined();
    expect(pickAnswerProblem(1, 3)).toBeUndefined();
    expect(pickAnswerProblem(3, 3)).toBeUndefined();
    expect(pickAnswerProblem(4, 3)).toBe(
      "Можно выбрать до 3 подарков — верни лишнее и отправь снова",
    );
    expect(pickAnswerProblem(2, 1)).toBe(
      "Можно выбрать один подарок — верни лишнее и отправь снова",
    );
  });

  it("«до N подарков» — в родительном", () => {
    expect(upToGifts(3)).toBe("до 3 подарков");
    expect(upToGifts(11)).toBe("до 11 подарков");
    expect(upToGifts(21)).toBe("до 21 подарка");
  });

  it("предел 1 — без «до 1 подарка» (NG06)", () => {
    expect(pickLimitLabel(1)).toBe("1 подарок");
    expect(pickLimitLabel(1, { spelled: true })).toBe("один подарок");
    expect(pickLimitLabel(3)).toBe("до 3 подарков");
    expect(pickLimitLabel(5, { spelled: true })).toBe("до 5 подарков");
  });
});
