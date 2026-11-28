import type {
  CopyItemInputSchema,
  CreateWishlistInputSchema,
  MoveItemInputSchema,
  PatchWishlistInputSchema,
} from "@swipeit/core/api/wishlist/inputs";
import type { z } from "zod";

import { getTransport } from "../transport";
import type {
  CopyItemResponse,
  DeleteWishlistResponse,
  FriendWishlistsResponse,
  MoveItemResponse,
  Wishlist,
  WishlistsResponse,
} from "./types";

// Несколько вишлистов, как плейлисты (spec-multi-wishlists §3.2, L08):
// ряд своих вишлистов, создание, переименование, удаление, главный,
// перемещение и копия желания, вишлисты друга. Маршруты — во всех режимах,
// но экраны зовут их только при включённом флаге (isMultiWishlistsEnabled).

export type CreateWishlistInput = z.input<typeof CreateWishlistInputSchema>;
export type PatchWishlistInput = z.input<typeof PatchWishlistInputSchema>;
export type MoveItemInput = z.input<typeof MoveItemInputSchema>;
export type CopyItemInput = z.input<typeof CopyItemInputSchema>;

const listPath = (id: string) => `/wishlists/${encodeURIComponent(id)}`;
const itemPath = (id: string) => `/wishlist/items/${encodeURIComponent(id)}`;

// GET /wishlists — ряд: «Общий» первым, дальше по созданию; activeId —
// главный (туда летят «Хочу» из ленты).
export const getWishlists = (): Promise<WishlistsResponse> =>
  getTransport().request<WishlistsResponse>("GET", "/wishlists");

// POST /wishlists. makeActive — сразу сделать главным (решение владельца В7).
// Повтор названия и лимит — VALIDATION с текстом для поля.
export const createWishlist = (input: CreateWishlistInput): Promise<Wishlist> =>
  getTransport().request<Wishlist>("POST", "/wishlists", input);

// PATCH /wishlists/:id — переименовать («Общий» тоже можно).
export const updateWishlist = (
  id: string,
  patch: PatchWishlistInput,
): Promise<Wishlist> =>
  getTransport().request<Wishlist>("PATCH", listPath(id), patch);

// DELETE /wishlists/:id — желания переезжают в «Общий» (§2.7). «Общий» —
// FORBIDDEN «„Общий“ удалить нельзя».
export const deleteWishlist = (id: string): Promise<DeleteWishlistResponse> =>
  getTransport().request<DeleteWishlistResponse>("DELETE", listPath(id));

// POST /wishlists/:id/activate — сделать главным. Ответ — ряд с новым
// activeId.
export const activateWishlist = (id: string): Promise<WishlistsResponse> =>
  getTransport().request<WishlistsResponse>("POST", `${listPath(id)}/activate`);

// POST /wishlist/items/:id/move { wishlistId, order? } — та же строка в
// другом вишлисте, наверху. order — только для «Отменить»: вернуть на
// прежнее место (from из ответа). merged — в цели подарок уже был.
export const moveWishlistItem = (
  id: string,
  input: MoveItemInput,
): Promise<MoveItemResponse> =>
  getTransport().request<MoveItemResponse>(
    "POST",
    `${itemPath(id)}/move`,
    input,
  );

// POST /wishlist/items/:id/copy { wishlistId } — новая строка с тем же
// ключом брони. alreadyThere — подарок там уже был, ничего не меняли.
export const copyWishlistItem = (
  id: string,
  input: CopyItemInput,
): Promise<CopyItemResponse> =>
  getTransport().request<CopyItemResponse>(
    "POST",
    `${itemPath(id)}/copy`,
    input,
  );

// GET /users/:id/wishlists — непустые вишлисты друга и какой открыть
// первым (§2.10). Не друг — NOT_FOUND.
export const getUserWishlists = (
  userId: string,
): Promise<FriendWishlistsResponse> =>
  getTransport().request<FriendWishlistsResponse>(
    "GET",
    `/users/${encodeURIComponent(userId)}/wishlists`,
  );
