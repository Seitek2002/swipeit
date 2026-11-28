import type { ItemAction } from "@/features/wishlist-edit";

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
  limitReached: boolean;
  // Ряд, ⋮ в шапке и вкладки-чипы.
  shown: boolean;
  // Строка «куда летят „Хочу“» — только при двух и больше.
  showTarget: boolean;
};

// Ряд виден с первого желания (тогда «Общий» и «+ Новый вишлист») или когда
// вишлистов уже больше одного. До первого желания и с выключенным флагом
// экран как раньше (DESIGN.md §8.3 «Пустой вишлист»).
export const wishlistRowOf = (
  state: Pick<WishlistsState, "enabled" | "lists">,
  wishCount: number,
): WishlistRow => {
  const { lists } = state;
  const anyWish =
    wishCount > 0 ||
    lists.some((list) => list.activeCount + list.givenCount > 0);
  const shown =
    state.enabled && lists.length > 0 && (lists.length > 1 || anyWish);
  const limitReached = lists.length >= MAX_WISHLISTS;
  return {
    canCreate: shown && !limitReached,
    limitReached: shown && limitReached,
    shown,
    showTarget: shown && lists.length > 1,
  };
};

// Подпись чипа для скринридера: «День рождения, 5 желаний, сюда попадают
// „Хочу“». Видимое название обрезается многоточием, здесь — полное.
export const listChipLabel = (
  list: Pick<WishlistSummary, "activeCount" | "name">,
  isMain: boolean,
): string =>
  [
    list.name,
    pluralize(list.activeCount, WISHES),
    ...(isMain ? ["сюда попадают „Хочу“"] : []),
  ].join(", ");

// Адрес вишлиста: главный — без ?list= (как раньше и как после «Хочу» в
// ленте), остальные — с ним.
export const listHref = (id: string, activeId: string | undefined): string =>
  id === activeId
    ? ROUTES.WISHLIST
    : `${ROUTES.WISHLIST}?list=${encodeURIComponent(id)}`;

// ConfirmDialog удаления (spec §2.7, DESIGN.md §7): желания переезжают в
// «Общий» (как бы его ни переименовали), ссылка закрывается.
export const deleteListDialog = (
  name: string,
  wishes: number,
  defaultName: string,
): { description: string; title: string } => ({
  title: `Удалить вишлист „${name}“?`,
  description: [
    wishes > 0
      ? `${pluralize(wishes, WISHES)} перенесём в „${defaultName}“.`
      : "",
    "Ссылка на этот вишлист перестанет работать.",
  ]
    .filter(Boolean)
    .join(" "),
});

// Пустой вишлист (не «Общий», spec §4.1): не главный — предлагаем сделать
// главным и свайпать; главный — просто смотреть подарки.
export const emptyListText = (isMain: boolean) =>
  isMain
    ? {
        title:
          "Пока пусто. Свайпай ленту — или перенеси сюда желания из других вишлистов.",
        action: "Смотреть подарки",
      }
    : {
        title:
          "Пока пусто. Отметь его главным и свайпай ленту — или перенеси сюда желания из других вишлистов.",
        action: "Свайпать в этот вишлист",
      };

export const activatedToast = (name: string) =>
  `Теперь „Хочу“ попадают в „${name}“`;

// Свайп влево по строке (как в чатах): самые частые пункты меню ⋮ под
// пальцем. «Хочу» — «Подарили» и удалить, при двух вишлистах и больше
// первым «Переместить» (spec §4.2: 3 × 72 = 216 px, на 360 px видна бирка
// с фото; «Копировать» в свайп не ставим — хватит меню). «Подарили» —
// вернуть и удалить. Остальное (вариант, заметка, порядок) — в меню.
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
          ? [{ action: "move", label: "Переместить" } as const]
          : []),
        { action: "given", label: "Подарили" },
        DELETE_ACTION,
      ];
