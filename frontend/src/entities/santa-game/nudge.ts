import {
  SANTA_WISHES_ENOUGH,
  type SantaMember,
  type SantaSummary,
  type SantaWishlistStatus,
  type WishlistSummary,
  countInSantaBudget,
  santaWishlistStatus,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { formatPrice } from "@/shared/lib/format";

export { SANTA_WISHES_ENOUGH, type SantaWishlistStatus };

// Вишлист участника до жеребьёвки (auto-tasks-ux-6 Z03): одно правило core
// для строки в списке, подсказки «Собери вишлист» и подтверждения
// жеребьёвки — по числу желаний в бюджете игры, которое считает сервер.
// Вишлист есть, но в бюджете ничего — «мало», не «без вишлиста» (T28).
// Ответ без wishesInBudget (старый сервер) — по hasWishlist.
export const memberWishlistStatus = (
  member: Pick<SantaMember, "hasWishlist" | "wishesInBudget">,
): SantaWishlistStatus =>
  santaWishlistStatus({
    hasWishlist: member.hasWishlist ?? false,
    inBudget:
      member.wishesInBudget ?? (member.hasWishlist ? SANTA_WISHES_ENOUGH : 0),
  });

// Чего не хватает моему вишлисту в игре (auto-tasks-ux-8 WM03); null —
// готов. Одно правило для своей строки в игре и карточки в списке игр
// (auto-tasks-ux-9): «Собери вишлист» при желаниях, которые просто дороже
// бюджета, — неправда.
// - empty — желаний нет;
// - few — 1–2 в бюджете;
// - over-budget — желания есть, но все дороже бюджета (T28).
export type SantaWishesGap = "empty" | "few" | "over-budget";

export const santaWishesGap = (
  member: Pick<SantaMember, "hasWishlist" | "wishesInBudget">,
): null | SantaWishesGap => {
  const status = memberWishlistStatus(member);
  if (status === "ready") return null;
  if (status === "none") return "empty";
  return (member.wishesInBudget ?? 0) === 0 ? "over-budget" : "few";
};

// Текст по santaWishesGap (WM03). short — одна строка на 360 px: в своей
// строке под ней ещё «Санта увидит: …» (auto-tasks-ux-7 WL01), в карточке
// списка — аватары рядом.
export const santaWishesHint = (
  gap: SantaWishesGap,
  budget: number,
  { short = false }: { short?: boolean } = {},
): string => {
  const price = formatPrice(budget);
  switch (gap) {
    case "over-budget":
      // С подлежащим (T30, 3.9): «Ничего в бюджете» читалось как «в игре
      // ничего нет».
      return short
        ? `В вишлисте ничего до ${price}`
        : `В твоём вишлисте ничего до ${price} — добавь пару подешевле`;
    case "few":
      return short
        ? "Мало желаний в бюджете"
        : `Мало желаний в бюджете ${price} — добавь пару`;
    case "empty":
      return short
        ? "Пока пусто"
        : "Собери вишлист, чтобы твоему Санте было проще";
  }
};

// Подсказка «Собери вишлист, чтобы твоему Санте было проще» (PRD §7.2 P1,
// auto-tasks-pm-3 R06): моя игра до или после жеребьёвки, где у меня меньше
// трёх желаний в бюджете игры — то же правило, что у строки участника
// (Z03). Из нескольких — с самой ранней датой обмена.
export type SantaNudge = {
  budget: number;
  gameId: string;
  // Чего не хватает выбранному вишлисту — текст карточки в списке игр.
  gap: SantaWishesGap;
  // Выбранный в игре вишлист, если «Хочу» из ленты летят не в него (главный
  // другой, spec-multi-wishlists §2.9): плашка зовёт собрать его, а не
  // свайпать. Нет поля — считаем главный, он же выбранный.
  list?: { id: string; name: string };
  title: string;
};

type NudgeList = Pick<WishlistSummary, "id" | "isDefault" | "name">;

// Какой вишлист считать для игры (spec §2.9): выбранный (SantaMe.wishlist),
// если он ещё есть в ряду, иначе «Общий» — так считает и сервер. Вишлист
// один (ряда нет или в нём один) — undefined: главный, он же единственный.
export const santaNudgeListId = (
  summary: Pick<SantaSummary, "me">,
  lists: readonly NudgeList[],
): string | undefined => {
  if (lists.length < 2) return undefined;
  const picked = summary.me?.wishlist?.id;
  if (picked && lists.some((list) => list.id === picked)) return picked;
  return lists.find((list) => list.isDefault)?.id;
};

// Куда ведёт «Собрать вишлист» подсказки: в выбранный вишлист, если он не
// главный; иначе — в главный.
export const santaNudgeHref = (nudge: Pick<SantaNudge, "list">): string =>
  nudge.list
    ? `${ROUTES.WISHLIST}?list=${encodeURIComponent(nudge.list.id)}`
    : ROUTES.WISHLIST;

// Мои игры, где мало желаний в бюджете, — по вишлисту, выбранному для
// каждой игры (spec §2.9), а не по главному.
export const santaWishlistNudge = (
  games: readonly SantaSummary[],
  meId: null | string,
  {
    activeId,
    lists = [],
    pricesOf,
  }: {
    // Главный: туда летят «Хочу» из ленты.
    activeId?: string;
    // Мой ряд вишлистов (пусто — флаг выключен или ряд не нужен).
    lists?: readonly NudgeList[];
    // Нижние цены активных желаний вишлиста (null — цена не указана);
    // listId undefined — главный.
    pricesOf: (listId: string | undefined) => ReadonlyArray<null | number>;
  },
): null | SantaNudge => {
  if (!meId) return null;
  const mine = games
    .filter((summary) => summary.game.participantIds.includes(meId))
    .map((summary) => ({ summary, listId: santaNudgeListId(summary, lists) }))
    .flatMap(({ summary, listId }) => {
      const prices = pricesOf(listId);
      const gap = santaWishesGap({
        hasWishlist: prices.length > 0,
        wishesInBudget: countInSantaBudget(prices, summary.game.budget),
      });
      return gap ? [{ summary, listId, gap }] : [];
    })
    .sort((a, b) =>
      a.summary.game.exchangeDate.localeCompare(b.summary.game.exchangeDate),
    );
  const first = mine[0];
  if (!first) return null;
  const chosen =
    first.listId && first.listId !== activeId
      ? lists.find((list) => list.id === first.listId)
      : undefined;
  return {
    gameId: first.summary.game.id,
    title: first.summary.game.title,
    budget: first.summary.game.budget,
    gap: first.gap,
    ...(chosen ? { list: { id: chosen.id, name: chosen.name } } : {}),
  };
};
