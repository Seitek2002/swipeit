// Порог отправки в моке: обёртка над Db вокруг правила @swipeit/core
// (BACKEND.md B02).
import {
  SHARE_UNLOCK_WISHES,
  shouldUnlockShare,
} from "@swipeit/core/logic/share-threshold";
import { distinctWishCount } from "@swipeit/core/logic/wishlists";

import type { Db } from "./db";

export { SHARE_UNLOCK_WISHES };

// Разных подарков в «Хочу» во всех вишлистах человека (spec-multi-wishlists
// §2.8): копия в другом вишлисте не накручивает порог и бейдж.
export const countActiveWishes = (db: Db, userId: string): number =>
  distinctWishCount(db.wishlistItems[userId] ?? []);

// Одна проверка для всех, кто добавляет желание в «Хочу»: порог пройден
// впервые — ставим shareUnlockedAt и говорим клиенту (бант или тост).
export const checkShareUnlock = (
  db: Db,
  userId: string,
  at: string,
): boolean => {
  const meta = (db.wishlistMeta[userId] ??= {
    ownerId: userId,
    hideReservationCount: false,
  });
  if (!shouldUnlockShare(countActiveWishes(db, userId), meta.shareUnlockedAt))
    return false;
  meta.shareUnlockedAt = at;
  return true;
};
