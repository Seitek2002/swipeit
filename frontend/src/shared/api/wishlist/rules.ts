// Правила нескольких вишлистов — из пакета @swipeit/core (spec §3.1): одни у
// экранов, мока, LAN-сервера и backend.
export {
  DEFAULT_WISHLIST_NAME,
  distinctWishCount,
  itemKeyOf,
  listNameForOthers,
  MAX_WISHLISTS,
  pickSantaWishlist,
  sameWishlistName,
  showListName,
  WISHLIST_ERRORS,
  WISHLIST_NAME_COUNTER_FROM,
  WISHLIST_NAME_MAX,
} from "@swipeit/core/logic/wishlists";
export { WishlistNameSchema } from "@swipeit/core/api/wishlist/inputs";
