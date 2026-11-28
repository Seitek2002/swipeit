import type { ItemAction } from "@/features/wishlist-edit";

import { santaWishlistChoiceHref } from "@/entities/santa-game";
import type {
  WishlistItem,
  WishlistSummary,
  WishlistsState,
} from "@/entities/wishlist";

import { MAX_WISHLISTS } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { pluralize } from "@/shared/lib/format";

// Ряд вишлистов на «Моём вишлисте» (spec-multi-wishlists §4.1). Чистые
// правила — для тестов.

const WISHES = ["желание", "желания", "желаний"] as const;

export type WishlistRow = {
  // «+ Новый вишлист» в ряду; на лимите его нет — подпись в настройках.
  canCreate: boolean;
  // Вишлист один (решение владельца по В1, NG03): ряда, чипа и ⋮ в шапке
  // нет — только «+ Новый вишлист» под заголовком.
  createOnly: boolean;
  limitReached: boolean;
  // Ряд, ⋮ в шапке и вкладки-чипы — со второго вишлиста.
  shown: boolean;
};

// Ряд виден, когда вишлистов больше одного. С одним — после первого
// желания только «+ Новый вишлист» (одно слово «Общий» без пары читалось как
// «общий с друзьями», UX-аудит WL ux-7 В1). До первого желания и с
// выключенным флагом экран как раньше (DESIGN.md §8.3 «Пустой вишлист»).
export const wishlistRowOf = (
  state: Pick<WishlistsState, "enabled" | "lists">,
  wishCount: number,
): WishlistRow => {
  const { lists } = state;
  const anyWish =
    wishCount > 0 ||
    lists.some((list) => list.activeCount + list.givenCount > 0);
  const shown = state.enabled && lists.length > 1;
  const createOnly = state.enabled && lists.length === 1 && anyWish;
  const limitReached = lists.length >= MAX_WISHLISTS;
  return {
    canCreate: shown && !limitReached,
    createOnly,
    limitReached: shown && limitReached,
    shown,
  };
};

// Подпись чипа для скринридера: «День рождения, 5 желаний, сюда попадают
// «Хочу»». Видимое название обрезается многоточием, здесь — полное.
export const listChipLabel = (
  list: Pick<WishlistSummary, "activeCount" | "name">,
  isMain: boolean,
): string =>
  [
    list.name,
    pluralize(list.activeCount, WISHES),
    ...(isMain ? ["сюда попадают «Хочу»"] : []),
  ].join(", ");

// Адрес вишлиста: главный — без ?list= (как раньше и как после «Хочу» в
// ленте), остальные — с ним.
export const listHref = (id: string, activeId: string | undefined): string =>
  id === activeId
    ? ROUTES.WISHLIST
    : `${ROUTES.WISHLIST}?list=${encodeURIComponent(id)}`;

// «в игре „Офис НГ“» или «в играх „Офис НГ“, „Семья“».
const inGames = (titles: readonly string[]) =>
  `${titles.length > 1 ? "в играх" : "в игре"} ${titles
    .map((title) => `«${title}»`)
    .join(", ")}`;

type ListDeletion = {
  // Название «Общего» (как бы его ни переименовали).
  defaultName: string;
  // Удаляем главный: «Хочу» полетят в «Общий» (UX-аудит WL02).
  isMain: boolean;
  name: string;
  // Игры, где Санта видит этот вишлист, — он увидит «Общий» (§5.3).
  santaGames: readonly string[];
  // Ссылка в демо — снимок (local, lan): у друзей она откроется и после
  // удаления (UX-аудит WL12, NG04; решение владельца).
  snapshotLinks: boolean;
  // Желаний переедет в «Общий».
  wishes: number;
};

// ConfirmDialog удаления (spec §2.7, DESIGN.md §7): куда переедут желания,
// куда полетят «Хочу», что увидит Санта, что будет со ссылкой.
export const deleteListDialog = ({
  defaultName,
  isMain,
  name,
  santaGames,
  snapshotLinks,
  wishes,
}: ListDeletion): { description: string; title: string } => ({
  title: `Удалить вишлист «${name}»?`,
  description: [
    wishes > 0
      ? `${pluralize(wishes, WISHES)} перенесём в «${defaultName}».`
      : "",
    isMain ? `«Хочу» будут попадать в «${defaultName}».` : "",
    santaGames.length > 0
      ? `Санта ${inGames(santaGames)} будет видеть «${defaultName}».`
      : "",
    snapshotLinks
      ? "В демо ссылка хранит сам вишлист — у кого она уже есть, тот её откроет."
      : "Ссылка на этот вишлист перестанет работать.",
  ]
    .filter(Boolean)
    .join(" "),
});

// Один тост после удаления (UX-аудит WL02): главное, что поменялось, —
// куда летят «Хочу» и что видит Санта. santaGames — из ответа сервера.
export const listDeletedToast = ({
  defaultName,
  isMain,
  name,
  santaGames,
}: Omit<ListDeletion, "snapshotLinks" | "wishes">): string => {
  if (isMain && santaGames.length > 0) {
    return `Вишлист удалён. «Хочу» попадают в «${defaultName}», его же видит Санта ${inGames(santaGames)}`;
  }
  if (isMain)
    return `Вишлист удалён. «Хочу» теперь попадают в «${defaultName}»`;
  if (santaGames.length > 0) {
    return `Вишлист удалён. Санта ${inGames(santaGames)} теперь видит «${defaultName}»`;
  }
  return `Вишлист «${name}» удалён`;
};

// Кнопка «Поменять» в тосте удаления (OR02): вишлист видел Санта одной
// игры — экран этой игры сразу с выбором вишлиста, нескольких — список игр.
// Игр нет — кнопки нет.
export const santaChangeHref = (
  games: ReadonlyArray<{ id: string }>,
): null | string => {
  const [game] = games;
  if (!game) return null;
  return games.length === 1 ? santaWishlistChoiceHref(game.id) : ROUTES.SANTA;
};

export const santaChangeAction = (
  games: ReadonlyArray<{ id: string }>,
  go: (href: string) => void,
): { label: string; onClick: () => void } | undefined => {
  const href = santaChangeHref(games);
  return href ? { label: "Поменять", onClick: () => go(href) } : undefined;
};

// Пустой вишлист (не «Общий», spec §4.1, UX-аудит WL13): не главный —
// предлагаем пустить сюда «Хочу» и свайпать; главный — просто смотреть
// подарки. Перенести желания можно только из другого вишлиста — так и
// говорим.
export const emptyListText = (isMain: boolean) =>
  isMain
    ? {
        title:
          "Пока пусто. Свайпай ленту — или перенеси сюда желания: ⋮ у желания в другом вишлисте.",
        action: "Смотреть подарки",
      }
    : {
        title:
          "Пока пусто. Пусть «Хочу» попадают сюда — и свайпай ленту. Или перенеси сюда желания: ⋮ у желания в другом вишлисте.",
        action: "Свайпать в этот вишлист",
      };

export const activatedToast = (name: string) =>
  `Теперь «Хочу» попадают в «${name}»`;

// Свайп влево по строке (как в чатах): самые частые пункты меню ⋮ под
// пальцем. «Хочу» — «Подарили» и удалить, при двух вишлистах и больше
// первым «Перенести» (spec §4.2; короче «Переместить», чтобы три кнопки
// по 64 px оставили на виду фото бирки, UX-аудит WL14; «Копировать» в
// свайп не ставим — хватит меню). «Подарили» — вернуть и удалить.
// Остальное (вариант, заметка, порядок) — в меню.
export type WishSwipeAction = {
  action: Extract<ItemAction, "delete" | "given" | "move" | "restore">;
  label: string;
  tone?: "danger";
};

const DELETE_ACTION: WishSwipeAction = {
  action: "delete",
  label: "Удалить",
  tone: "danger",
};

export const wishSwipeActions = (
  status: WishlistItem["status"],
  hasManyLists: boolean,
): WishSwipeAction[] =>
  status === "given"
    ? [{ action: "restore", label: "Вернуть" }, DELETE_ACTION]
    : [
        ...(hasManyLists
          ? [{ action: "move", label: "Перенести" } as const]
          : []),
        { action: "given", label: "Подарили" },
        DELETE_ACTION,
      ];
