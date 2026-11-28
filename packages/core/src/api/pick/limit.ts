// «Сколько можно выбрать» в ссылке-фильтре «Выбери подарок сам»: правило
// общее для мока, сервера и экрана друга.

// Больше 20 — уже не «выбери пару подарков», а вся лента.
export const PICK_LIMIT_MAX = 20;

// Отправить выбор можно с одним «Хочу» (ux-7 NG01): предел — сверху, а не
// обязательное число. Иначе другу с узким фильтром, которому понравились
// 1–2 подарка, приходилось лайкать то, что не нравится.
export const PICK_SEND_MIN = 1;

// Без предела под колодой цель — «хотя бы три» (DESIGN.md §8.6: «после
// 3+»): кнопка «Отправить выбор» появляется с третьим «Хочу». Кончилась
// колода раньше — отправить можно и 1–2 (PICK_SEND_MIN).
export const PICK_MIN_DEFAULT = 3;

// Со скольких «Хочу» под колодой кнопка «Отправить выбор»: с пределом —
// с первого, без предела — с трёх.
export const minPicksFor = (maxPicks?: number) =>
  maxPicks === undefined ? PICK_MIN_DEFAULT : PICK_SEND_MIN;

// Выбор помещается в лимит: нет лимита — помещается любой.
export const fitsPickLimit = (count: number, maxPicks?: number) =>
  maxPicks === undefined || count <= maxPicks;

// «до 3 подарков», «до 21 подарка» — родительный после «до». Для предела 1
// не годится («до 1 подарка», NG06) — там pickLimitLabel.
export const upToGifts = (count: number) =>
  `до ${count} ${count % 10 === 1 && count % 100 !== 11 ? "подарка" : "подарков"}`;

// Предел словами: «до 3 подарков», а при пределе 1 — «1 подарок» (чип и
// карточка отправителя) или «один подарок» (spelled: экран друга, ошибка).
export const pickLimitLabel = (
  count: number,
  { spelled = false }: { spelled?: boolean } = {},
) => {
  if (count !== 1) return upToGifts(count);
  return spelled ? "один подарок" : "1 подарок";
};

// Проверка ответа друга — одна для мока и сервера: от одного «Хочу» до
// предела. undefined — можно отправлять.
export const pickAnswerProblem = (
  count: number,
  maxPicks?: number,
): string | undefined => {
  if (count < PICK_SEND_MIN) return "Сначала выбери хотя бы один подарок";
  if (!fitsPickLimit(count, maxPicks)) {
    return `Можно выбрать ${pickLimitLabel(maxPicks ?? 0, { spelled: true })} — верни лишнее и отправь снова`;
  }
  return undefined;
};
