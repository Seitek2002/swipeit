import {
  ALL_IN,
  DRAW_FAILED_STATUS,
  type SantaSummary,
  drawFailedNow,
  drawLabel,
  drawScheduledAhead,
  gatheringStatus,
} from "@/entities/santa-game";

export type SantaCardStatus = { accent: boolean; text: string };

// Статус игры в списке. Подопечного называем, только когда конверт вскрыт —
// список не должен испортить сюрприз.
export const santaCardStatus = (
  summary: SantaSummary,
  needWishes: boolean,
  now: number,
): SantaCardStatus => {
  if (summary.game.status === "gathering") {
    if (summary.role === "invited") {
      return { text: "Тебя позвали — вступи", accent: true };
    }
    // Жеребьёвка по дате не прошла (R08): организатору — пора разобраться.
    if (drawFailedNow(summary)) {
      return { text: DRAW_FAILED_STATUS, accent: summary.role === "owner" };
    }
    // Мне мало желаний в бюджете игры (R06): Санте будет не из чего выбрать.
    if (needWishes) return { text: "Собери вишлист", accent: true };
    // Та же строка, что под конвертом (W09). Все в сборе — организатору
    // пора тянуть пары (V09): выделяем.
    const text = gatheringStatus(summary);
    if (text === ALL_IN) {
      // «По дате» до даты (auto-tasks-ux-8 OS01): тянуть пары не пора —
      // дата жеребьёвки, как под конвертом, без выделения.
      if (drawScheduledAhead(summary.game, now)) {
        return { text: drawLabel(summary), accent: false };
      }
      return { text, accent: summary.role === "owner" };
    }
    return { text, accent: false };
  }
  const me = summary.me;
  if (me?.envelope === "ready")
    return { text: "Письмо ждёт тебя", accent: true };
  if (needWishes) return { text: "Собери вишлист", accent: true };
  // Без падежа (auto-tasks-ux-8 OS07): «Ты Санта для Алина» — имя не
  // склонить без пола. «Даришь: Алина» — как «Вишлист / Имя» (NG02).
  if (me?.ward) return { text: `Даришь: ${me.ward.name}`, accent: false };
  return { text: "Жеребьёвка прошла", accent: false };
};
