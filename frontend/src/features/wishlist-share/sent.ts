"use client";

import type { Wishlist } from "@/shared/api";
import { useAppMode } from "@/shared/lib/app-status";
import {
  getActiveUserId,
  useSessionStore,
  useWishlistSentStore,
} from "@/shared/store";

import {
  type SentReminder,
  sentKey,
  sentReminder,
  sentSignatureOf,
  wishlistSignature,
} from "./model";

// Вишлист с желаниями — ответ GET /wishlist: wishlist — какой это вишлист
// (у каждого своя отметка отправки, spec-multi-wishlists §4.5).
type Sent = {
  items: ReadonlyArray<{ id: string; status: "active" | "given" }>;
  wishlist?: Pick<Wishlist, "id" | "isDefault">;
};

// Ссылку собрали («Поделиться», «Скопировать», QR) — запоминаем, что было в
// этом вишлисте (G06).
export const rememberSent = ({ items, wishlist }: Sent) => {
  const userId = getActiveUserId();
  if (userId) {
    useWishlistSentStore
      .getState()
      .remember(sentKey(userId, wishlist), wishlistSignature(items));
  }
};

// Отправляли ли этот вишлист с этого устройства (ux-8 WM05): диалог
// удаления говорит о ссылке, только если она есть. Нет вишлиста — нет.
export const useWasSent = (
  list: null | Pick<Wishlist, "id" | "isDefault"> | undefined,
): boolean => {
  const userId = useSessionStore((state) => state.activeUserId);
  return useWishlistSentStore((state) =>
    Boolean(
      userId &&
      list &&
      sentSignatureOf(state.byUser, userId, list) !== undefined,
    ),
  );
};

// Как показать напоминание о своей дате над этим вишлистом (G06). Пока
// вишлист не пришёл — как раньше.
export const useSentReminder = (data: Sent | undefined): SentReminder => {
  const userId = useSessionStore((state) => state.activeUserId);
  const list = data?.wishlist;
  const sent = useWishlistSentStore((state) =>
    userId ? sentSignatureOf(state.byUser, userId, list) : undefined,
  );
  const mode = useAppMode();
  if (!data) return "default";
  return sentReminder({
    current: wishlistSignature(data.items),
    sent,
    snapshotLinks: mode !== "remote",
  });
};
