import type { FriendWishlistsResponse } from "@/entities/wishlist";

import {
  type MyReservation,
  type OpenedWishlist,
  showListName,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

// Куда ведут фото и название строки «Я дарю» (UX-аудит X03): бронь по
// ссылке — обратно на эту ссылку (путь даёт сервер: «/w/?d=…» в демо,
// короткая ссылка потом), у друга из списка — его профиль на вишлисте с
// этим подарком (spec-multi-wishlists §3.5; без wishlistId — открытый по
// умолчанию). У старой ссылки без пути вести некуда — строка без ссылки.
export const reservationWishlistHref = ({
  byLink,
  owner,
  wishlistId,
  wishlistUrl,
}: Pick<MyReservation, "byLink" | "owner" | "wishlistId" | "wishlistUrl">):
  null | string => {
  if (wishlistUrl) return wishlistUrl;
  if (byLink) return null;
  const profile = ROUTES.FRIEND_PROFILE(owner.id);
  return wishlistId
    ? `${profile}&list=${encodeURIComponent(wishlistId)}`
    : profile;
};

// Подпись под названием подарка: «Тимур · по ссылке · из вишлиста «День
// рождения» · на Новый год». «По ссылке» — чтобы человек по ссылке не
// сливался с демо-другом того же имени. Название вишлиста — только если его
// показываем (у «Общего» его нет, spec-multi-wishlists §3.5); не склоняем.
// Название уже называет повод (вишлист «Новый год» на Новый год) — повод не
// повторяем (UX-аудит WL16): occasion — строка без повтора
// (occasionUnderName), пустая — повода нет или он в названии.
export const reservationCaption = ({
  byLink,
  closed,
  listName,
  occasion,
  ownerName,
}: {
  byLink?: boolean;
  closed: boolean;
  listName?: string;
  // Готовая строка повода; пустая — не показываем.
  occasion: string;
  ownerName: string;
}): string =>
  [
    ownerName,
    byLink && "по ссылке",
    listName && `из вишлиста «${listName}»`,
    occasion,
    closed && "уже подарено",
  ]
    .filter(Boolean)
    .join(" · ");

// Подпись строки «Открывал по ссылке»: повод, если он есть, и «по ссылке».
// У удалённого вишлиста повода уже нет — только «по ссылке».
export const openedCaption = (occasion: string, deleted = false): string =>
  [!deleted && occasion, "по ссылке"].filter(Boolean).join(" · ");

// Нижняя строка «Открывал по ссылке» (spec-multi-wishlists §3.5): с
// названием вишлиста — «Посмотреть вишлист «День рождения»» (имя человека
// уже строкой выше, без склонения); у «Общего» названия нет. Вишлист удалили —
// строка ведёт на «Этот вишлист удалили» и так и подписана.
export const openedLinkLabel = ({
  deleted,
  listName,
}: Pick<OpenedWishlist, "deleted" | "listName">): string =>
  deleted
    ? "Этот вишлист удалили"
    : listName
      ? `Посмотреть вишлист «${listName}»`
      : "Посмотреть вишлист";

// Карточка «Через 5 дней у Нурай — посмотреть вишлист» (spec §2.10): у
// друга с несколькими вишлистами ведёт на вишлист к дню рождения (самый
// новый из таких — ряд идёт по созданию), если он есть среди видимых. Нет
// такого или вишлист один — профиль, как раньше. Открытый по умолчанию — без
// ?list=. Название — как гостю (UX-аудит WL03): у непереименованного
// «Общего» его нет — «вишлист «Общий»» читалось как «общий на всех».
export const birthdayListLink = (
  friendId: string,
  data: FriendWishlistsResponse | undefined,
): { href: string; listName?: string } => {
  const profile = ROUTES.FRIEND_PROFILE(friendId);
  const lists = data?.lists ?? [];
  if (lists.length < 2) return { href: profile };
  const birthday = [...lists]
    .reverse()
    .find((list) => list.occasion?.kind === "birthday");
  if (!birthday) return { href: profile };
  return {
    href:
      birthday.id === data?.openId
        ? profile
        : `${profile}&list=${encodeURIComponent(birthday.id)}`,
    ...(showListName(birthday) ? { listName: birthday.name } : {}),
  };
};
