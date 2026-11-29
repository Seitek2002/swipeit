import {
  ALL_IN,
  DRAW_FAILED_STATUS,
  type SantaSummary,
  type SantaWishesGap,
  drawFailedNow,
  drawLabel,
  drawScheduledAhead,
  gatheringStatus,
  santaWishesHint,
} from "@/entities/santa-game";

export type SantaCardStatus = { accent: boolean; text: string };

// Мне мало желаний в бюджете игры (R06) — тот же текст по состоянию, что в
// своей строке игры (auto-tasks-ux-8 WM03): «Собери вишлист» при пяти
// желаниях дороже бюджета — неправда. Пусто — «Собери вишлист»: «Пока
// пусто» в карточке без «Санта увидит: …» непонятно о чём.
const wishesText = (gap: SantaWishesGap, budget: number) =>
  gap === "empty"
    ? "Собери вишлист"
    : santaWishesHint(gap, budget, { short: true });

// Статус игры в списке. Подопечного называем, только когда конверт вскрыт —
// список не должен испортить сюрприз. wishes — чего не хватает моему
// вишлисту в этой игре (плашка Санты, SantaNudge.gap); null — хватает или
// подсказка про другую игру.
export const santaCardStatus = (
  summary: SantaSummary,
  wishes: null | SantaWishesGap,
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
    // Та же строка, что под конвертом (W09). Все в сборе — организатору
    // пора тянуть пары (V09): выделяем — и раньше, чем нехватку его
    // собственных желаний (auto-tasks-ux-10-santa): иначе карточка молчит о
    // главном деле организатора.
    const text = gatheringStatus(summary);
    const ownerMayDraw =
      text === ALL_IN &&
      summary.role === "owner" &&
      !drawScheduledAhead(summary.game, now);
    if (ownerMayDraw) return { text, accent: true };
    // Мне мало желаний в бюджете игры (R06): Санте будет не из чего выбрать.
    if (wishes) {
      return { text: wishesText(wishes, summary.game.budget), accent: true };
    }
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
  if (wishes) {
    return { text: wishesText(wishes, summary.game.budget), accent: true };
  }
  // Без падежа (auto-tasks-ux-8 OS07): «Ты Санта для Алина» — имя не
  // склонить без пола. «Даришь: Алина» — как «Вишлист / Имя» (NG02).
  if (me?.ward) return { text: `Даришь: ${me.ward.name}`, accent: false };
  return { text: "Жеребьёвка прошла", accent: false };
};
