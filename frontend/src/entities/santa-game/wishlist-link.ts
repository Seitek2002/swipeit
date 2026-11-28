import { ROUTES } from "@/shared/config";

// Экран игры сразу со шторкой «Какой вишлист увидит твой Санта»
// (auto-tasks-ux-7 OR02): кнопка «Поменять» в тосте после удаления
// вишлиста, который видел Санта, — человек сразу выбирает другой вместо
// вишлиста по умолчанию.
export const SANTA_WISHLIST_PARAM = "wishlist";

export const santaWishlistChoiceHref = (gameId: string) =>
  `${ROUTES.SANTA_GAME(gameId)}&${SANTA_WISHLIST_PARAM}=1`;
