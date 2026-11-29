import { describe, expect, it } from "vitest";

import { santaCollectToast } from "./model";

describe("плашка Санты: «Собрать» (auto-tasks-ux-8 OS03)", () => {
  it("тост называет вишлист и бюджет", () => {
    expect(santaCollectToast("День рождения", "2 000 сом")).toBe(
      "Теперь «Хочу» — в «День рождения», подарки до 2 000 сом",
    );
  });
});
