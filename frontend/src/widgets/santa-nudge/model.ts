import { type SantaSummary, santaNudgeListId } from "@/entities/santa-game";

import type { WishlistSummary } from "@/shared/api";

// Тост после «Собрать «День рождения»» в плашке Санты (auto-tasks-ux-8
// OS03): куда теперь летят «Хочу» и какой фильтр включили — «Вернуть»
// рядом отменяет и то и другое.
export const santaCollectToast = (listName: string, budget: string) =>
  `Теперь «Хочу» — в «${listName}», подарки до ${budget}`;

// Тот же тост, когда вишлист один (или ни одного): «Хочу» и так летят в
// главный — говорим только про фильтр (auto-tasks-ux-9 OT01).
export const santaBudgetToast = (budget: string) =>
  `Подарки до ${budget} — для Санты`;

// Что сделать в ленте для игры: фильтр «до бюджета» и, при двух вишлистах и
// больше, — выбранный в игре вишлист главным (spec-multi-wishlists §2.9).
export type SantaCollect = {
  budget: number;
  list?: { id: string; name: string };
};

// «Собрать вишлист» из своей строки игры (OT01) — по игре из адреса.
// Вишлист — тот же, что считает плашка (santaNudgeListId): выбранный, если
// он ещё есть, иначе «Общий»; один вишлист — без него, только фильтр.
export const santaCollectOf = (
  summary: Pick<SantaSummary, "me"> & {
    game: Pick<SantaSummary["game"], "budget">;
  },
  lists: readonly Pick<WishlistSummary, "id" | "isDefault" | "name">[],
): SantaCollect => {
  const listId = santaNudgeListId(summary, lists);
  const list = lists.find((item) => item.id === listId);
  return {
    budget: summary.game.budget,
    ...(list ? { list: { id: list.id, name: list.name } } : {}),
  };
};
