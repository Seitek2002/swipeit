import {
  type WishlistSummary,
  countInSantaBudget,
  pickSantaWishlist,
} from "@/shared/api";
import { formatPrice, pluralize } from "@/shared/lib/format";

// Какой вишлист увидит Санта (spec-multi-wishlists §2.9, §4.8): выбор при
// вступлении, в форме новой игры и в шторке «Поменять» на экране игры.
// Выбор есть только при двух вишлистах и больше: с одним «Общим» экраны —
// как раньше.

// Вишлист по умолчанию — правило core (pickSantaWishlist): с поводом
// «Новый год», иначе с таким названием, иначе «Общий»; из нескольких —
// самый новый. В ряду GET /wishlists даты создания нет, но порядок — «Общий»
// первым, дальше по созданию: место в ряду и есть дата.
export const defaultSantaWishlistId = (
  lists: readonly WishlistSummary[],
): string | undefined =>
  pickSantaWishlist(
    lists.map((list, index) => ({
      ...list,
      createdAt: String(index).padStart(4, "0"),
    })),
  )?.id;

// Выбранный в списке: свой выбор, если такой вишлист ещё есть, иначе — по
// умолчанию.
export const chosenSantaWishlistId = (
  lists: readonly WishlistSummary[],
  picked: string | undefined,
): string | undefined =>
  picked && lists.some((list) => list.id === picked)
    ? picked
    : defaultSantaWishlistId(lists);

const WISHES = ["желание", "желания", "желаний"] as const;

// Подпись строки: «5 желаний, 3 в бюджете 2 000 сом». inBudget ещё не
// посчитан (цены грузятся) или бюджета нет — только число желаний.
export const santaListCaption = ({
  activeCount,
  budget,
  inBudget,
}: {
  activeCount: number;
  budget: null | number;
  inBudget: number | undefined;
}): string => {
  if (activeCount === 0) return "Пока пусто";
  const wishes = pluralize(activeCount, WISHES);
  if (inBudget === undefined || budget === null) return wishes;
  return `${wishes}, ${inBudget} в бюджете ${formatPrice(budget)}`;
};

// Желание вишлиста для подсчёта «в бюджете»: товар — нижняя цена каталога
// (undefined — ещё грузится), своё — что указал владелец. Как на сервере:
// своё без нижней цены — по верхней.
export type ChoiceItem =
  | { custom: { priceMax?: number; priceMin?: number }; kind: "custom" }
  | { kind: "product"; productId: string };

// Сколько желаний в бюджете; undefined — цены товаров ещё не пришли.
export const wishesInBudgetOf = (
  items: readonly ChoiceItem[],
  budget: number,
  priceOfProduct: (productId: string) => null | number | undefined,
): number | undefined => {
  const prices: Array<null | number> = [];
  for (const item of items) {
    if (item.kind === "custom") {
      prices.push(item.custom.priceMin ?? item.custom.priceMax ?? null);
      continue;
    }
    const price = priceOfProduct(item.productId);
    if (price === undefined) return undefined;
    prices.push(price);
  }
  return countInSantaBudget(prices, budget);
};
