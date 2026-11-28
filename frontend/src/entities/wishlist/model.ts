import {
  MAX_WISHLISTS,
  type WishlistSummary,
  type WishlistsResponse,
  apiErrorReason,
  getMyWishlist,
  getWishlists,
  isApiError,
  wishlistKeys,
} from "@/shared/api";

// Типы вишлиста — контракт API в shared/api (см. entities/user/model.ts).
export type {
  FriendWishlistSummary,
  FriendWishlistsResponse,
  Occasion,
  SwipeResponse,
  Wishlist,
  WishlistCover,
  WishlistItem,
  WishlistMeta,
  WishlistResponse,
  WishlistSummary,
  WishlistsResponse,
} from "@/shared/api";

// Запросы без хуков: их берут хуки api.ts и тесты (QueryObserver).

// Свой вишлист: без listId — главный (ключ как до нескольких вишлистов).
// Каждый вишлист — свой ключ: переключение не перечитывает соседние.
export const wishlistQuery = (listId?: string) => ({
  queryKey: wishlistKeys.mine(listId),
  queryFn: () => getMyWishlist(listId),
});

export const wishlistsQuery = () => ({
  queryKey: wishlistKeys.lists(),
  queryFn: getWishlists,
});

// Ряд вишлистов для экранов (spec §4.1, §4.3, §4.8). С выключенным флагом —
// пусто, и экраны выглядят как раньше: ряда, плашки и выбора нет.
export type WishlistsState = {
  // Главный: сюда летят «Хочу» из ленты.
  active?: WishlistSummary;
  activeId?: string;
  // Можно создать ещё один: флаг включён и меньше MAX_WISHLISTS (на лимите
  // «+ Новый вишлист» не показываем).
  canCreate: boolean;
  // Флаг сборки (isMultiWishlistsEnabled).
  enabled: boolean;
  // Больше одного: плашка над колодой, свайп «Переместить», выбор в Санте.
  hasMany: boolean;
  // Ряд пришёл (или флаг выключен — ждать нечего).
  isLoaded: boolean;
  lists: WishlistSummary[];
};

export const wishlistsStateOf = (
  enabled: boolean,
  data: undefined | WishlistsResponse,
): WishlistsState => {
  const lists = enabled ? (data?.lists ?? []) : [];
  const activeId = enabled ? data?.activeId : undefined;
  return {
    active: lists.find((list) => list.id === activeId),
    activeId,
    canCreate: enabled && Boolean(data) && lists.length < MAX_WISHLISTS,
    enabled,
    hasMany: lists.length > 1,
    isLoaded: !enabled || Boolean(data),
    lists,
  };
};

// Открытый вишлист не нашёлся: его удалили (на другом телефоне, по ссылке
// из Санты) или id чужой — экран уходит на главный.
export const isWishlistMissing = (error: unknown): boolean =>
  isApiError(error) && error.code === "NOT_FOUND";

// Ссылка удалённого вишлиста (spec §5.2): экран «Этот вишлист удалили», а
// не «Ссылка больше не работает».
export const isWishlistDeleted = (error: unknown): boolean =>
  apiErrorReason(error) === "WISHLIST_DELETED";
