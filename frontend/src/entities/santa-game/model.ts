import {
  MIN_SANTA_PARTICIPANTS,
  type SantaMember,
  type SantaSummary,
  type SantaView,
  type SantaWardItem,
  drawIssueWithInvites,
} from "@/shared/api";
import { formatDayMonth, formatPrice } from "@/shared/lib/format";

import { DRAW_FAILED_STATUS, drawFailedNow } from "./draw-failed";

export type { SantaMember, SantaSummary, SantaView, SantaWardItem };

// «Бюджет до 2 000 сом. Обмен подарками 27 декабря.» (reference.html).
export const santaTerms = (game: SantaView["game"]) =>
  `Бюджет до ${formatPrice(game.budget)}. Обмен подарками ${formatDayMonth(game.exchangeDate)}.`;

// «Ты организатор» (T30, 3.13): на карточке игры и под заголовком экрана
// игры. Отдельной строкой рядом с условиями — статус карточки она не
// вытесняет. Важно после передачи роли: раньше новый организатор видел
// только «Даришь: Нурай». null — я не организатор.
export const santaOwnerLine = (view: Pick<SantaView, "role">) =>
  view.role === "owner" ? "Ты организатор" : null;

export const ALL_IN = "Все в сборе — можно тянуть пары";

// То же у участника и позванного: тянуть пары — не им.
export const ALL_IN_WAIT = "Все в сборе — ждём жеребьёвки";

type GatheringView = Pick<SantaView, "drawIssue" | "members" | "role"> & {
  game: Pick<SantaView["game"], "invitedIds" | "participantIds">;
};

// Почему тянуть пары ещё нельзя — глазами смотрящего. Организатору —
// drawIssue сервера. Остальным его не присылают (S05: в нём имена из
// исключений) — только то, что видно по составу: «Ждём, пока вступят:
// Нурай» или «Нужно хотя бы 3 участника…»; исключения — забота
// организатора. null — причины нет.
export const gatheringIssue = (view: GatheringView): null | string => {
  if (view.role === "owner") return view.drawIssue;
  const names = new Map(view.members.map((member) => [member.id, member.name]));
  return drawIssueWithInvites(
    view.game.participantIds,
    view.game.invitedIds,
    [],
    undefined,
    (id) => names.get(id) || "кто-то",
  );
};

// Состояние сбора одной строкой — одинаково под конвертом и в списке игр
// (UX-аудит W09): причина, по которой тянуть пары ещё нельзя («Ждём, пока
// вступят: Нурай», «Нужно хотя бы 3 участника…»), иначе — «Все в сборе».
export const gatheringStatus = (view: GatheringView) =>
  gatheringIssue(view) ?? (view.role === "owner" ? ALL_IN : ALL_IN_WAIT);

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString("ru", {
    hour: "2-digit",
    minute: "2-digit",
  });

// «6 декабря, 20:00» — дата жеребьёвки «По дате» с временем (OR03).
export const drawAtText = (drawAt: string) =>
  `${formatDayMonth(drawAt)}, ${timeOf(drawAt)}`;

// Подпись под запечатанным конвертом (DESIGN.md §7 SantaEnvelope): дата
// жеребьёвки, если она назначена, иначе — состояние сбора. Жеребьёвка по
// дате не прошла (Y09) — так и пишем: прошедшая дата крупно сбивала с толку.
export const drawLabel = (
  view: GatheringView &
    Pick<SantaView, "game"> &
    Partial<Pick<SantaView, "drawFailed">>,
) => {
  if (drawFailedNow({ drawFailed: view.drawFailed, game: view.game })) {
    return DRAW_FAILED_STATUS;
  }
  // С временем (auto-tasks-ux-7 OR03): «Жеребьёвка 5 декабря» без него
  // читалось как «весь день 5-го можно вступать».
  return view.game.drawAt
    ? `Жеребьёвка ${drawAtText(view.game.drawAt)}`
    : gatheringStatus(view);
};

// Срок на экране приглашения в игру «По дате» (OR03): ссылку в офисе
// открывают через день-два, и «вступлю потом» после даты — это уже
// «Жеребьёвка прошла». «Когда все соберутся» и прошедшая дата — null.
export const santaJoinDeadline = (
  game: Pick<SantaView["game"], "drawAt">,
  now: number,
): null | string =>
  game.drawAt && Date.parse(game.drawAt) > now
    ? `Жеребьёвка ${formatDayMonth(game.drawAt)} в ${timeOf(game.drawAt)} — вступи до неё`
    : null;

// Текст приглашения в игру — «Позвать по ссылке», «Позвать друзей» (Y06) и
// «Позвать» в карточке списка. Игра «По дате» (Z04) — до когда вступить:
// кто не успел до жеребьёвки, в игру уже не попадёт. Дата прошла (жеребьёвка
// не прошла, R08) — срок не пишем, как у «Когда все соберутся».
export const santaInviteText = (
  game: Pick<SantaView["game"], "budget" | "drawAt" | "exchangeDate" | "title">,
  now: number,
) => {
  const head = `Тайный Санта «${game.title}»: бюджет до ${formatPrice(game.budget)}, обмен ${formatDayMonth(game.exchangeDate)}.`;
  return game.drawAt && Date.parse(game.drawAt) > now
    ? `${head} Вступай до ${drawAtText(game.drawAt)} — потом жеребьёвка`
    : `${head} Вступай!`;
};

// Имя организатора (Z02) — в «напиши организатору (Данияр)». После
// «Передать роль» (S04) он меняется посреди игры. Имени нет — undefined.
export const ownerName = (
  view: Pick<SantaView, "members"> & {
    game: Pick<SantaView["game"], "ownerId">;
  },
): string | undefined =>
  view.members.find((member) => member.id === view.game.ownerId)?.name.trim() ||
  undefined;

// Вступивших меньше трёх (Y06): тянуть пары рано — главное действие
// «Позвать друзей», а не выключенная «Провести жеребьёвку».
export const needsMoreMembers = (
  view: Pick<SantaView, "game" | "members" | "role">,
) =>
  view.game.status === "gathering" &&
  (view.role === "owner" || view.role === "participant") &&
  view.members.filter((member) => member.joined).length <
    MIN_SANTA_PARTICIPANTS;

// Жеребьёвка «По дате» ещё впереди (auto-tasks-ux-8 OS01): игра ждёт
// назначенного часа, а не «вступили трое».
export const drawScheduledAhead = (
  game: Pick<SantaView["game"], "drawAt" | "status">,
  now: number,
): boolean =>
  game.status === "gathering" &&
  game.drawAt !== undefined &&
  Date.parse(game.drawAt) > now;

// Главная (мандариновая) кнопка до жеребьёвки — у тех, кто в игре:
// - вступивших меньше трёх (Y06) — «Позвать друзей»;
// - организатор, «Когда все соберутся» или дата уже прошла — «Провести
//   жеребьёвку»;
// - организатор, «По дате» до даты (OS01) — «Позвать друзей»: HR разослал
//   ссылку на 30 человек, вступили первые трое — большая «Провести
//   жеребьёвку» закрыла бы игру для остальных. Провести раньше можно
//   текстовой кнопкой под ней (canDrawEarly) — с подтверждением.
// null — главной кнопки нет (участник в сборе, позванный, после жеребьёвки).
export const santaMainAction = (
  view: Pick<SantaView, "game" | "members" | "role">,
  now: number,
): "draw" | "invite" | null => {
  if (needsMoreMembers(view)) return "invite";
  if (view.role !== "owner" || view.game.status !== "gathering") return null;
  return drawScheduledAhead(view.game, now) ? "invite" : "draw";
};

// «Провести жеребьёвку раньше» — текстовая кнопка под «Позвать друзей» в
// игре «По дате» до даты (OS01).
export const canDrawEarly = (
  view: Pick<SantaView, "game" | "members" | "role">,
  now: number,
): boolean =>
  view.role === "owner" &&
  !needsMoreMembers(view) &&
  drawScheduledAhead(view.game, now);
