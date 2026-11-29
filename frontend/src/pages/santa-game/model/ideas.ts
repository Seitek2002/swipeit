import type { Product } from "@/entities/product";

import type { Audience } from "@/shared/config";

// Идеи для Санты (auto-tasks P05, PRD §6.3 «Санта сразу видит, что
// подарить»): у подопечного в бюджете меньше трёх желаний — показываем
// подарки из каталога в бюджете игры. Вкус подопечного не используем — он
// приватный (BACKEND §4.6); свайпов не пишем. Кому подарок — «для неё / для
// него» из профиля (auto-tasks-ux-8 OS02): коллеге-мужчине не предлагаем
// тени. Не знаем — только подарки для всех. Детские вещи (kids, решение PM
// 29.11.2026) — не идея для взрослого коллеги: лента self их и так не
// отдаёт, но правило здесь — явное, на случай другого источника товаров.

export const SANTA_IDEAS_COUNT = 6;
export const SANTA_IDEAS_PER_CATEGORY = 2;
// Идеи нужны, пока в бюджете меньше стольких желаний.
export const SANTA_IDEAS_BELOW = 3;

export const needsSantaIdeas = (inBudgetCount: number) =>
  inBudgetCount < SANTA_IDEAS_BELOW;

// Подарок подходит подопечному: для всех — всегда, «для неё / для него» —
// только если он такой же.
export const fitsWard = (product: Pick<Product, "audience">, ward?: Audience) =>
  product.audience === "all" || product.audience === ward;

// Из ленты — до 6 подарков не дороже бюджета (по нижней цене), для
// подопечного (fitsWard), не детские, не больше двух из одной категории и без
// того, что уже в вишлисте подопечного.
export const santaIdeas = (
  products: readonly Product[],
  budget: number,
  wishlistProductIds: ReadonlySet<string>,
  audience?: Audience,
): Product[] => {
  const perCategory = new Map<string, number>();
  const ideas: Product[] = [];
  for (const product of products) {
    if (ideas.length >= SANTA_IDEAS_COUNT) break;
    if (product.priceMin > budget) continue;
    if (!fitsWard(product, audience)) continue;
    if (product.kids === true) continue;
    if (wishlistProductIds.has(product.id)) continue;
    const used = perCategory.get(product.category) ?? 0;
    if (used >= SANTA_IDEAS_PER_CATEGORY) continue;
    perCategory.set(product.category, used + 1);
    ideas.push(product);
  }
  return ideas;
};
