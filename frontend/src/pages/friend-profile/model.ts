import type {
  FriendWishlistSummary,
  FriendWishlistsResponse,
} from "@/entities/wishlist";

import { listNameForOthers } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { pluralize } from "@/shared/lib/format";

// Ряд вишлистов в профиле друга (spec-multi-wishlists §2.10, §4.9). Чистые
// правила — для тестов.

export type FriendListsView = {
  // Какой вишлист друга открыт: ?list=, если он среди видимых, иначе тот,
  // что сервер открывает первым (openId — ближайшая дата повода, без дат —
  // «Общий»). До ответа — из адреса.
  openId?: string;
  // ?list= для запроса вишлиста. Без него сервер сам открывает openId: тот
  // же кэш, что у профиля без параметра.
  queryListId?: string;
  // Ряд чипов — только при двух и больше видимых вишлистах.
  shown: boolean;
  // ?list= больше не среди видимых (вишлист удалили или в нём пусто) —
  // экран уходит на вишлист по умолчанию.
  stale: boolean;
};

export const friendListsViewOf = (
  data: FriendWishlistsResponse | undefined,
  listParam: null | string,
): FriendListsView => {
  const lists = data?.lists ?? [];
  const known = !data || lists.some((list) => list.id === listParam);
  const param = (listParam && known && listParam) || undefined;
  return {
    openId: param ?? data?.openId ?? undefined,
    queryListId: param,
    stale: Boolean(listParam) && !known,
    shown: lists.length > 1,
  };
};

// Адрес профиля с вишлистом: открытый по умолчанию — без ?list= (как
// раньше), остальные — с ним.
export const friendListHref = (
  friendId: string,
  listId: string,
  openId: null | string | undefined,
): string =>
  listId === openId
    ? ROUTES.FRIEND_PROFILE(friendId)
    : `${ROUTES.FRIEND_PROFILE(friendId)}&list=${encodeURIComponent(listId)}`;

// Чип вишлиста друга (ux-8 WM01): непереименованный «Мои желания» у друга —
// «Все желания», иначе на чужом экране он читается как свой. aria-label —
// то же название и число желаний.
export const friendChipOf = (
  list: Pick<FriendWishlistSummary, "activeCount" | "isDefault" | "name">,
): { label: string; name: string } => {
  const name = listNameForOthers(list);
  return {
    name,
    label: `${name}, ${pluralize(list.activeCount, ["желание", "желания", "желаний"])}`,
  };
};
