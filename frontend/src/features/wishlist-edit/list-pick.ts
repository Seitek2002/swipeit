import type { WishlistItem, WishlistSummary } from "@/entities/wishlist";

import { itemKeyOf } from "@/shared/api";
import { pluralize } from "@/shared/lib/format";

// Шторка выбора «Переместить в…» / «Скопировать в…» (spec-multi-wishlists
// §4.2). Чистые правила — для тестов.

export type PickMode = "copy" | "move";

export const PICK_TITLES: Record<PickMode, string> = {
  copy: "Скопировать в…",
  move: "Переместить в…",
};

export type PickRow = {
  // Подарок там уже есть: строка приглушена, подпись «Уже есть».
  alreadyThere: boolean;
  caption: string;
  // Копию туда не положить; переместить можно — сольём (§2.4).
  disabled: boolean;
  list: WishlistSummary;
};

type Item = Pick<WishlistItem, "id" | "originId" | "source">;
type ListItem = Pick<WishlistItem, "id" | "originId" | "source" | "status">;

// Тот же подарок среди «Хочу» вишлиста — по ключу брони (как findTwin
// сервера): копия своего желания несёт originId.
export const hasTwinIn = (item: Item, listItems: readonly ListItem[]) => {
  const key = itemKeyOf(item);
  return listItems.some(
    (entry) =>
      entry.status === "active" &&
      entry.id !== item.id &&
      itemKeyOf(entry) === key,
  );
};

const WISHES = ["желание", "желания", "желаний"] as const;

export const listCaption = (activeCount: number): string =>
  activeCount > 0 ? pluralize(activeCount, WISHES) : "Пока пусто";

// Строки шторки: все вишлисты, кроме того, где желание лежит (fromId), в
// порядке ряда. itemsOf — желания вишлиста, если уже пришли: пока нет,
// «Уже есть» не пишем — сервер всё равно ответит «Уже есть в „…“».
export const pickRowsOf = ({
  fromId,
  item,
  itemsOf,
  lists,
  mode,
}: {
  fromId: string | undefined;
  item: Item;
  itemsOf: (listId: string) => readonly ListItem[] | undefined;
  lists: readonly WishlistSummary[];
  mode: PickMode;
}): PickRow[] =>
  lists
    .filter((list) => list.id !== fromId)
    .map((list) => {
      const listItems = itemsOf(list.id);
      const alreadyThere = Boolean(listItems && hasTwinIn(item, listItems));
      return {
        alreadyThere,
        caption: alreadyThere ? "Уже есть" : listCaption(list.activeCount),
        disabled: alreadyThere && mode === "copy",
        list,
      };
    });
