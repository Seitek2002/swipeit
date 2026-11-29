import { PICK_SEND_MIN, minPicksFor, upToGifts } from "@/shared/api";
import { plural, pluralize } from "@/shared/lib/format";

// Счётчик выбора друга по ссылке-фильтру и лимит «Сколько можно выбрать».
//
// Сервер знает «Хочу» после ответа на свайп, а лимит должен держать сразу:
// третий «Хочу» при лимите 3 — и колода уже стоит, четвёртый не поставить,
// даже если ответ ещё в пути. Поэтому к выбору с сервера добавляем свои
// свежие «Хочу» и отмены: true — выбран, false — отменён («Вернуть»).
export type PickOverrides = ReadonlyMap<string, boolean>;

// Выбранные сейчас товары: с сервера и свои свежие поверх — их снимает
// «Выбрать заново» (ux-9 NJ02).
export const pickedIds = (
  serverIds: readonly string[],
  overrides: PickOverrides,
) => {
  const picked = new Set(serverIds);
  overrides.forEach((liked, id) => {
    if (liked) picked.add(id);
    else picked.delete(id);
  });
  return [...picked];
};

export const countPicks = (
  serverIds: readonly string[],
  overrides: PickOverrides,
) => pickedIds(serverIds, overrides).length;

// Экран «Выбрано N из N» (лимит выбран): пока есть что вернуть — заменить
// подарок через «Вернуть», как раньше. После перезагрузки истории «Вернуть»
// нет (она только в памяти) — «Выбрать заново» снимает выбор и кладёт колоду
// с начала (ux-9 NJ02), а текст не обещает кнопку, которой нет.
export const pickFullText = (canUndo: boolean) =>
  canUndo
    ? "Больше выбрать нельзя. Отправь выбор — или верни карточку, чтобы заменить подарок."
    : "Больше выбрать нельзя. Отправь выбор — или выбери заново.";

export type PickProgress = {
  // Можно отправить выбор кнопкой под колодой.
  canSend: boolean;
  // Колода кончилась — отправить можно и меньше цели «хотя бы три» (NG01).
  canSendAtEnd: boolean;
  count: number;
  // Лимит выбран полностью — колода стоит.
  full: boolean;
  // Сколько ещё до отправки.
  left: number;
  maxPicks?: number;
};

// С лимитом отправить можно с первого «Хочу» (лимит — сверху, NG01), без
// лимита кнопка под колодой — с трёх.
export const pickProgress = (
  count: number,
  maxPicks?: number,
): PickProgress => {
  const min = minPicksFor(maxPicks);
  return {
    count,
    maxPicks,
    left: Math.max(0, min - count),
    canSend: count >= min,
    canSendAtEnd: count >= PICK_SEND_MIN,
    full: maxPicks !== undefined && count >= maxPicks,
  };
};

const gifts = (count: number) =>
  `${count} ${plural(count, ["подарок", "подарка", "подарков"])}`;

// Шаг «Выбери…» на приглашении: без лимита — «хотя бы три», с лимитом —
// «до N» (NG01: не «Выбери 3 подарка» рядом с «Можно выбрать до 3»).
export const pickGoalText = (maxPicks?: number) => {
  if (maxPicks === undefined) return "Выбери хотя бы три подарка";
  return maxPicks === 1
    ? "Выбери один подарок"
    : `Выбери ${upToGifts(maxPicks)}`;
};

// Кнопка на приглашении: при лимите 1 — в единственном числе (NG06).
export const startButtonText = (maxPicks?: number) =>
  maxPicks === 1 ? "Выбрать подарок" : "Выбрать подарки";

// Строка под колодой, пока отправлять рано. С лимитом это только «0 из N»:
// отправить можно с первого «Хочу».
export const progressText = ({ count, left, maxPicks }: PickProgress) => {
  if (count === 0 || maxPicks !== undefined) return pickGoalText(maxPicks);
  return `Ещё ${gifts(left)} — и можно отправить`;
};

// Конец колоды без лимита при 1–2 «Хочу» (NG01): главная кнопка «Отправить
// выбор (1)» над «Начать заново» — иначе друг застревает. null — кнопка не
// нужна: выбора нет или кнопка уже стоит под колодой.
export const deckEndSendText = ({
  canSend,
  canSendAtEnd,
  count,
}: PickProgress) =>
  canSendAtEnd && !canSend ? `Отправить выбор (${count})` : null;

// Текст ссылки-ответа — и для «Поделиться», и для «Скопировать» (NG07):
// голый адрес в чате непонятен.
export const answerShareText = (count: number) =>
  `Вот что мне нравится — ${pluralize(count, ["подарок", "подарка", "подарков"])}`;

// Отметка «выбор отправлен» на устройстве (T30, 3.5; shared/store/pick-sent):
// у каждой ссылки-фильтра своя, у каждого профиля своя.
export const pickSentKey = (userId: string, requestId: string) =>
  `${userId}:${requestId}`;

// Отпечаток выбора: порядок «Хочу» не важен.
export const pickSignature = (ids: readonly string[]) =>
  [...ids].sort().join(",");

// Повторное открытие приглашения: выбор отправлен и с тех пор не менялся —
// экран «Выбор отправлен». Поменял выбор (или выбрал заново) — снова лента:
// новую ссылку ещё не отправляли.
export const isPickSent = (sent: string | undefined, ids: readonly string[]) =>
  ids.length > 0 && sent === pickSignature(ids);

// Подпись под «Выбор отправлен». Имя — подлежащим, в именительном (P11,
// G07). Лимит выбран — заменить подарок можно только «Выбрать заново»; без
// лимита можно и добавить.
export const pickSentText = (fromName: string, full: boolean) =>
  `${fromName} увидит его по твоей ссылке. ${
    full
      ? "Чтобы заменить подарок, выбери заново и отправь ссылку снова."
      : "Можно добавить подарки и отправить ссылку снова."
  }`;
