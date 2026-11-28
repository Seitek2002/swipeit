import { getTransport } from "../transport";
import type {
  CustomWish,
  DeleteItemResponse,
  ExternalWishlist,
  GivenItemResponse,
  GuestWishlist,
  Occasion,
  OpenedWishlist,
  SwipeContext,
  SwipeDecision,
  SwipeResponse,
  WishlistItem,
  WishlistMeta,
  WishlistResponse,
} from "./types";

export const createSwipe = (input: {
  context: SwipeContext;
  decision: SwipeDecision;
  productId: string;
  variantChoice?: Record<string, string>;
  // «Хочу» в этот вишлист из меню карточки (spec §2.3, §4.4): главный не
  // меняется. Без него — в главный. Только в своей ленте.
  wishlistId?: string;
}): Promise<SwipeResponse> =>
  getTransport().request<SwipeResponse>("POST", "/swipes", input);

export const undoSwipe = (
  context: SwipeContext,
): Promise<{ productId: string; wishCount: number }> =>
  getTransport().request("POST", "/swipes/undo", { context });

export const restartSwipes = (
  context: SwipeContext,
): Promise<{ removed: number }> =>
  getTransport().request("POST", "/swipes/restart", { context });

// GET /wishlist?list= — открытый вишлист; без listId — главный (spec §3.2).
// typeof — на случай, если функцию отдадут в queryFn напрямую: React Query
// передаёт первым аргументом свой контекст.
export const getMyWishlist = (listId?: string): Promise<WishlistResponse> =>
  getTransport().request<WishlistResponse>(
    "GET",
    "/wishlist",
    undefined,
    typeof listId === "string" && listId ? { list: listId } : undefined,
  );

const itemPath = (id: string) => `/wishlist/items/${encodeURIComponent(id)}`;

// Ответ — само желание и порог отправки (TECH_SPEC §6 «Порог отправки»):
// пятым может стать и своё желание.
export type CreateCustomWishResponse = WishlistItem & {
  shareJustUnlocked: boolean;
  wishCount: number;
};

// wishlistId — открытый на экране вишлист (spec §2.3), без него — главный.
// Одним объектом: функцию отдают в mutationFn, а второй аргумент там —
// контекст React Query.
export const createCustomWish = (
  custom: CustomWish & { wishlistId?: string },
): Promise<CreateCustomWishResponse> =>
  getTransport().request<CreateCustomWishResponse>(
    "POST",
    "/wishlist/items",
    custom,
  );

export const updateWishlistItem = (
  id: string,
  patch: {
    note?: string;
    priority?: WishlistItem["priority"];
    variantChoice?: Record<string, string>;
  },
): Promise<WishlistItem> =>
  getTransport().request<WishlistItem>("PATCH", itemPath(id), patch);

// DeleteItemResponse контракта: imageOrphaned — на фото своего желания
// больше не ссылается ни одна строка (spec §2.6), только тогда клиент
// удаляет фото. Нет поля — сервер до нескольких вишлистов, копий там нет.
export type DeleteWishlistItemResponse = WishlistItem &
  Partial<Pick<DeleteItemResponse, "imageOrphaned">>;

export const deleteWishlistItem = (
  id: string,
): Promise<DeleteWishlistItemResponse> =>
  getTransport().request<DeleteWishlistItemResponse>("DELETE", itemPath(id));

export const undeleteWishlistItem = (
  item: WishlistItem,
): Promise<WishlistItem> =>
  getTransport().request<WishlistItem>(
    "POST",
    `${itemPath(item.id)}/undelete`,
    item,
  );

// ids — все желания вишлиста в нужном порядке; wishlistId — какого (без
// него — главного).
export const reorderWishlist = (
  ids: string[],
  { wishlistId }: { wishlistId?: string } = {},
): Promise<{ ok: true }> =>
  getTransport().request(
    "POST",
    "/wishlist/reorder",
    wishlistId ? { ids, wishlistId } : { ids },
  );

// GivenItemResponse контракта: alsoGiven — копии этого подарка в других
// вишлистах, их тоже отметили (spec §2.5). Нет поля — сервер до нескольких
// вишлистов.
export type MarkGivenResponse = WishlistItem &
  Partial<Pick<GivenItemResponse, "alsoGiven">>;

export const markWishlistItemGiven = (
  id: string,
  given: { at: string; fromName?: string; fromUserId?: string },
): Promise<MarkGivenResponse> =>
  getTransport().request<MarkGivenResponse>(
    "POST",
    `${itemPath(id)}/given`,
    given,
  );

export const restoreWishlistItem = (
  id: string,
  options: { undo?: boolean } = {},
): Promise<WishlistItem> =>
  getTransport().request<WishlistItem>(
    "POST",
    `${itemPath(id)}/restore`,
    options,
  );

// Повод и сообщение — вишлиста wishlistId (без него — главного),
// hideReservationCount — человека (spec §2.1).
export const updateWishlistMeta = (patch: {
  hideReservationCount?: boolean;
  message?: string;
  occasion?: null | Occasion;
  wishlistId?: string;
}): Promise<WishlistMeta> =>
  getTransport().request<WishlistMeta>("PATCH", "/wishlist/meta", patch);

// Относительный путь /w/?d=… — адрес сайта добавляет клиент. wishlistId —
// какой вишлист отправляем (spec §4.5): с L06 сервер без него отвечает
// VALIDATION.
export const shareWishlist = ({
  wishlistId,
}: { wishlistId?: string } = {}): Promise<{ url: string }> =>
  getTransport().request<{ url: string }>(
    "POST",
    "/wishlist/share",
    wishlistId ? { wishlistId } : undefined,
  );

// «Возможно, тебе подарили это» — по поводу вишлиста wishlistId (без него —
// главного).
export const dismissGivenHint = ({
  wishlistId,
}: { wishlistId?: string } = {}): Promise<{ ok: true }> =>
  getTransport().request(
    "POST",
    "/wishlist/given-hint/dismiss",
    wishlistId ? { wishlistId } : undefined,
  );

// guestId — гость без профиля: кто открыл ссылку (X03, «Открывал по ссылке»).
export const importExternalWishlist = (
  encoded: string,
  guestId?: string,
): Promise<ExternalWishlist> =>
  getTransport().request<ExternalWishlist>("POST", "/external-wishlists", {
    encoded,
    guestId,
  });

// «Открывал по ссылке» на «Друзьях» (X03).
export const getOpenedWishlists = (): Promise<OpenedWishlist[]> =>
  getTransport().request<OpenedWishlist[]>("GET", "/me/opened-wishlists");

// listId — какой из вишлистов друга (spec §2.10); без него — тот, что
// сервер открывает первым (pickFriendWishlist).
export const getUserWishlist = (
  userId: string,
  { listId }: { listId?: string } = {},
): Promise<GuestWishlist> =>
  getTransport().request<GuestWishlist>(
    "GET",
    `/users/${encodeURIComponent(userId)}/wishlist`,
    undefined,
    listId ? { list: listId } : undefined,
  );
