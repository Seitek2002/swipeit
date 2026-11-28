import { isWishlistDeleted } from "@/entities/wishlist";

import { WISHLIST_ERRORS, isApiError } from "@/shared/api";
import { REMOTE_COPY, ROUTES } from "@/shared/config";
import { genitive } from "@/shared/lib/format";

// Следующий шаг гостя после брони и внизу страницы (auto-tasks P01, виральная
// петля PRD §5: тот, кому дарят, приводит тех, кто дарит).
//   collect — профиля нет или в «Хочу» меньше 5: «Собрать свой вишлист»;
//   send — отправка уже открыта: «Отправь свой вишлист в ответ».
export type GuestNextStep = "collect" | "send";

export const guestNextStep = ({
  hasProfile,
  shareUnlocked,
}: {
  hasProfile: boolean;
  shareUnlocked: boolean;
}): GuestNextStep => (hasProfile && shareUnlocked ? "send" : "collect");

// Ссылка удалённого вишлиста (spec-multi-wishlists §5.2): NOT_FOUND с
// причиной WISHLIST_DELETED. Сервер без кодов причин — тем же текстом.
export const isDeletedWishlistError = (error: unknown): boolean =>
  isWishlistDeleted(error) ||
  (isApiError(error) &&
    error.code === "NOT_FOUND" &&
    error.message === WISHLIST_ERRORS.deleted);

// Кнопка на «Этот вишлист удалили» (§5.2): другу — его профиль (там другие
// вишлисты), остальным — «Собрать свой вишлист». Владельца знаем только по
// снимку ссылки; у короткой ссылки удалённого вишлиста его нет.
export const deletedWishlistAction = ({
  owner,
  friendIds,
}: {
  friendIds: readonly string[];
  owner?: { name: string; userId?: string };
}): { href: string; label: string } =>
  owner?.userId && owner.name.trim() && friendIds.includes(owner.userId)
    ? {
        href: ROUTES.FRIEND_PROFILE(owner.userId),
        label: `Открыть профиль ${genitive(owner.name)}`,
      }
    : { href: ROUTES.GIFTS, label: REMOTE_COPY.buildOwnWishlist };
