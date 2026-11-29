import { describe, expect, it } from "vitest";

import type { SantaSummary } from "@/entities/santa-game";

import { santaCardStatus } from "./model";

const now = new Date(2026, 10, 29, 12, 0).getTime();

const members = [
  { id: "u_me", name: "Данияр", joined: true },
  { id: "u_alina", name: "Алина", joined: true },
  { id: "u_nurai", name: "Нурай", joined: true },
];

const summary = (patch: {
  drawAt?: string;
  me?: unknown;
  role?: SantaSummary["role"];
  status?: "drawn" | "gathering";
}): SantaSummary =>
  ({
    role: patch.role ?? "owner",
    drawIssue: null,
    drawFailed: null,
    members,
    me: patch.me ?? null,
    game: {
      id: "sg_1",
      status: patch.status ?? "gathering",
      drawAt: patch.drawAt,
      participantIds: members.map((member) => member.id),
      invitedIds: [],
    },
  }) as unknown as SantaSummary;

describe("статус карточки игры (auto-tasks-ux-8 OS07, OS01)", () => {
  it("подопечный — без падежа: «Даришь: Алина»", () => {
    const drawn = summary({
      status: "drawn",
      role: "participant",
      me: { envelope: "opened", ward: { id: "u_alina", name: "Алина" } },
    });
    expect(santaCardStatus(drawn, false, now)).toEqual({
      text: "Даришь: Алина",
      accent: false,
    });
  });

  it("конверт не вскрыт — имени нет", () => {
    const ready = summary({
      status: "drawn",
      me: { envelope: "ready", ward: null },
    });
    expect(santaCardStatus(ready, false, now).text).toBe("Письмо ждёт тебя");
  });

  it("все в сборе: «Когда все соберутся» — выделено, «По дате» до даты — дата без выделения", () => {
    expect(santaCardStatus(summary({}), false, now)).toEqual({
      text: "Все в сборе — можно тянуть пары",
      accent: true,
    });
    const dated = summary({ drawAt: new Date(2026, 11, 6, 20).toISOString() });
    const status = santaCardStatus(dated, false, now);
    expect(status.accent).toBe(false);
    expect(status.text.replace(/ /g, " ")).toBe("Жеребьёвка 6 декабря, 20:00");
  });
});
