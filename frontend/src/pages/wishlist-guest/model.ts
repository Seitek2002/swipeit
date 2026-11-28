import { isWishlistDeleted } from "@/entities/wishlist";

import { WISHLIST_ERRORS, isApiError } from "@/shared/api";
import { REMOTE_COPY, ROUTES } from "@/shared/config";
import { knownGenitive } from "@/shared/lib/format";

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

// «Открыть профиль Даны»; имя не просклонять — «Открыть профиль: Эрлан»
// (NG02), а не «Открыть профиль Эрлан».
const profileLabel = (name: string, gender?: "female" | "male") => {
  const owner = knownGenitive(name, gender);
  return owner ? `Открыть профиль ${owner}` : `Открыть профиль: ${name.trim()}`;
};

// Кнопка на «Этот вишлист удалили» (§5.2): самому владельцу — его вишлист
// (NG04: желания переехали туда, «Собрать свой» звучало как «начни заново»),
// другу — его профиль (там другие вишлисты), остальным — «Собрать свой
// вишлист». Владельца знаем только по снимку ссылки; у короткой ссылки
// удалённого вишлиста его нет.
export const deletedWishlistAction = ({
  owner,
  friendIds,
  myId,
}: {
  friendIds: readonly string[];
  // Кто открыл ссылку; нет профиля — undefined.
  myId?: string;
  owner?: { gender?: "female" | "male"; name: string; userId?: string };
}): { href: string; label: string; mine?: true } => {
  if (myId && owner?.userId === myId) {
    return { href: ROUTES.WISHLIST, label: "Открыть мой вишлист", mine: true };
  }
  return owner?.userId && owner.name.trim() && friendIds.includes(owner.userId)
    ? {
        href: ROUTES.FRIEND_PROFILE(owner.userId),
        label: profileLabel(owner.name, owner.gender),
      }
    : { href: ROUTES.GIFTS, label: REMOTE_COPY.buildOwnWishlist };
};

// Подпись владельцу под «Этот вишлист удалили»: куда делись желания (NG04).
export const deletedWishlistMineText = (defaultName: string) =>
  `Желания из него — в «${defaultName}»`;
