import type { GuestWishlist } from "@/shared/api";

// Название вишлиста в шапке гостя (spec-multi-wishlists §4.7): «Вишлист
// Даны», под ним — «День рождения». С сервера — list (название, только если
// showName: у непереименованного «Общего» его нет), в снимке ссылки —
// meta.listName (туда его кладут только по тому же правилу). Нет ни того,
// ни другого — старая ссылка или «Общий»: шапка как раньше.
export const guestListTitle = (
  wishlist: Pick<GuestWishlist, "list" | "meta">,
): string | undefined => {
  const name = wishlist.list
    ? wishlist.list.showName
      ? wishlist.list.name
      : undefined
    : wishlist.meta.listName;
  return name?.trim() || undefined;
};
