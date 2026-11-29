import { withoutRemovedProducts } from "@/entities/product";
import type { SantaWardItem } from "@/entities/santa-game";

import { formatDayMonth, formatPrice, pluralize } from "@/shared/lib/format";

import { needsSantaIdeas } from "./ideas";

// Письмо Санты, когда подопечный сменил вишлист после жеребьёвки
// (auto-tasks-ux-7 OR07): купленное не из нового вишлиста (outsideList) —
// отдельно над списком, в «N желаний» и «в бюджете» его нет; под
// заголовком — когда вишлист обновился, без названия.

type WardItem = Pick<SantaWardItem, "outsideList" | "overBudget">;

// Купленное не из выбранного сейчас вишлиста и остальное — по порядку.
export const splitWardItems = <T extends WardItem>(items: readonly T[]) => ({
  boughtOutside: items.filter((item) => item.outsideList),
  list: items.filter((item) => !item.outsideList),
});

// «Вишлист: 10 желаний, 5 в бюджете» в письме — только вишлист подопечного.
export const wardLetterLine = (items: readonly WardItem[]) => {
  const { list } = splitWardItems(items);
  const inBudget = list.filter((item) => !item.overBudget).length;
  return `Вишлист: ${pluralize(list.length, ["желание", "желания", "желаний"])}, ${inBudget} в бюджете`;
};

// Над списком: что ты уже купил. Без рода: «Твоя покупка», не «Ты купил».
export const boughtOutsideLine = (title: string) => `Твоя покупка: ${title}`;

// Подопечный сменил вишлист после жеребьёвки — «Вишлист обновлён
// 6 декабря». Ни имени, ни названия вишлиста: оно личное.
export const listUpdatedCaption = (listUpdatedAt: string | undefined) =>
  listUpdatedAt ? `Вишлист обновлён ${formatDayMonth(listUpdatedAt)}` : null;

// Над идеями, когда вишлист подопечного пуст (T30, 3.15). Имя — в
// именительном: «у Тимура» без пола не построить («у Айгерим»).
export const emptyWardIdeasLine = (name: string, budget: number) =>
  `${name}: вишлист пока пустой. Вот что есть до ${formatPrice(budget)}`;

// Идеи из каталога — в письме и в шторке «Что подаришь?» по одному правилу
// (P05, T32): вишлист подопечного без купленного не из него (OR07) и без
// убранного из каталога (S07); в бюджете меньше трёх желаний — идеи, без
// того, что уже есть в вишлисте.
export const wardIdeasRule = <
  T extends WardItem & Pick<SantaWardItem, "productId">,
>(
  items: readonly T[],
  removedIds: ReadonlySet<string>,
) => {
  const list = withoutRemovedProducts(splitWardItems(items).list, removedIds);
  return {
    exclude: new Set(
      list.flatMap((item) => (item.productId ? [item.productId] : [])),
    ) as ReadonlySet<string>,
    list,
    show: needsSantaIdeas(list.filter((item) => !item.overBudget).length),
  };
};

// id товаров вишлиста подопечного без купленного не из него — по ним
// проверяют, не убран ли товар из каталога (S07).
export const wardProductIds = (
  items: readonly Pick<SantaWardItem, "outsideList" | "productId">[],
) =>
  items.flatMap((item) =>
    !item.outsideList && item.productId ? [item.productId] : [],
  );
