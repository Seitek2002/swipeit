"use client";

import { useQuery } from "@tanstack/react-query";

import type { Product } from "@/entities/product";

import { EMPTY_FILTERS, catalogKeys, getFeed } from "@/shared/api";
import type { Audience } from "@/shared/config";

import { santaIdeas } from "../model/ideas";

// Идеи из каталога в бюджете игры (P05): лента без записи свайпов, с
// запасом — чтобы набрать 6 из разных категорий. Подопечный «для него /
// для неё» (OS02) — лента с тем же фильтром, что «Показывать подарки»;
// не знаем — без фильтра, «для всех» отберёт santaIdeas. Один ключ запроса
// у письма и шторки «Что подаришь?» (T30, 3.15) — те же идеи без второго
// запроса.
export const useSantaIdeas = ({
  audience,
  budget,
  enabled = true,
  exclude,
}: {
  audience?: Audience;
  budget: number;
  enabled?: boolean;
  exclude: ReadonlySet<string>;
}): { ideas: Product[]; pending: boolean } => {
  const filters = {
    ...EMPTY_FILTERS,
    budget: { min: 0, max: budget },
    ...(audience && audience !== "all" ? { audience } : {}),
  };
  const feed = useQuery({
    queryKey: catalogKeys.feed("santa-ideas", filters),
    queryFn: () => getFeed({ filters, context: "self", limit: 30 }),
    enabled,
    staleTime: Infinity,
  });
  return {
    ideas: santaIdeas(feed.data?.items ?? [], budget, exclude, audience),
    pending: feed.isPending,
  };
};
