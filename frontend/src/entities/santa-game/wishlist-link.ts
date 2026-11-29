import { ROUTES } from "@/shared/config";

// Экран игры сразу со шторкой «Какой вишлист увидит твой Санта»
// (auto-tasks-ux-7 OR02): кнопка «Поменять» в тосте после удаления
// вишлиста, который видел Санта, — человек сразу выбирает другой вместо
// вишлиста по умолчанию.
export const SANTA_WISHLIST_PARAM = "wishlist";

export const santaWishlistChoiceHref = (gameId: string) =>
  `${ROUTES.SANTA_GAME(gameId)}&${SANTA_WISHLIST_PARAM}=1`;

// «Собрать вишлист» и «Добавить желание» в своей строке игры
// (auto-tasks-ux-9 OT01): лента «Подарков» делает то же, что «Собрать» в
// плашке Санты (OS03) — «Хочу» в выбранный в игре вишлист, фильтр «до
// бюджета» и тост с «Вернуть». Лента выполняет действие один раз и убирает
// параметр из адреса (widgets/santa-nudge).
export const SANTA_COLLECT_PARAM = "santa";

export const santaCollectHref = (gameId: string) =>
  `${ROUTES.GIFTS}?${SANTA_COLLECT_PARAM}=${encodeURIComponent(gameId)}`;
