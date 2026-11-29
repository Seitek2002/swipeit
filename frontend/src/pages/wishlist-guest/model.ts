import { isWishlistDeleted } from "@/entities/wishlist";

import { WISHLIST_ERRORS, isApiError } from "@/shared/api";
import { APP_TITLE, REMOTE_COPY, ROUTES } from "@/shared/config";
import { knownGenitive, wishlistTitleText } from "@/shared/lib/format";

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
// (NG02), а не «Открыть профиль Эрлан». Пол не собираем (NH02).
const profileLabel = (name: string) => {
  const owner = knownGenitive(name);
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
  owner?: { name: string; userId?: string };
}): { href: string; label: string; mine?: true } => {
  if (myId && owner?.userId === myId) {
    return { href: ROUTES.WISHLIST, label: "Открыть мой вишлист", mine: true };
  }
  return owner?.userId && owner.name.trim() && friendIds.includes(owner.userId)
    ? {
        href: ROUTES.FRIEND_PROFILE(owner.userId),
        label: profileLabel(owner.name),
      }
    : { href: ROUTES.GIFTS, label: REMOTE_COPY.buildOwnWishlist };
};

// Подпись владельцу под «Этот вишлист удалили»: куда делись желания (NG04).
export const deletedWishlistMineText = (defaultName: string) =>
  `Желания из него — в «${defaultName}»`;

// Вкладка гостя (ux-8 NH06): из чата открывают две-три ссылки — вкладки
// различаются по имени. Форма без падежа по полу, как заголовок: «Вишлист:
// Тимур — SwipeIt», «Вишлист Даны — SwipeIt»; у названного вишлиста —
// «Вишлист: Тимур, «Новый год» — SwipeIt».
export const guestTabTitle = (ownerName: string, listName?: string) => {
  const name = listName?.trim();
  return `${wishlistTitleText(ownerName)}${name ? `, «${name}»` : ""} — SwipeIt`;
};

// Вкладка гостя на время страницы (ux-9 NJ01). Уходя, возвращаем общий
// заголовок приложения, а не «прежний»: заголовок ставят и колода ссылки, и
// сам вишлист внутри неё, и прежний у вложенного — уже чужое имя. Next при
// клиентском переходе на /gifts/ свой «SwipeIt» заново не ставит, так что
// иначе «Вишлист: Тимур» оставался над своей лентой. Возвращает очистку для
// useEffect.
export const showGuestTabTitle = (page: { title: string }, title: string) => {
  page.title = title;
  return () => {
    page.title = APP_TITLE;
  };
};
