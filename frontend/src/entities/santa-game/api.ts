"use client";

import { useQueries, useQuery } from "@tanstack/react-query";

import {
  type WishlistSummary,
  catalogKeys,
  getMyWishlist,
  getProduct,
  getSantaGame,
  getSantaGames,
  santaKeys,
  wishlistKeys,
} from "@/shared/api";
import { useMounted } from "@/shared/lib/dom";
import { useSessionStore } from "@/shared/store";

import { type ChoiceItem, wishesInBudgetOf } from "./wishlist-choice";

// Мои игры: организую, участвую или позван. Обновляются по событию santa.
export const useSantaGames = () => {
  const mounted = useMounted();
  const userId = useSessionStore((state) => state.activeUserId);
  return useQuery({
    queryKey: santaKeys.list(),
    queryFn: getSantaGames,
    enabled: mounted && Boolean(userId),
  });
};

// Экран приглашения читает игру и без профиля: сервер отдаёт гостю превью
// с ролью guest, без пар и «моего» (UX-аудит X07). Событий у приглашений
// нет (BACKEND.md §5) — они перечитывают игру сами (refetchInterval).
export const useSantaGame = (
  id: string | undefined,
  {
    guest = false,
    refetchInterval,
  }: { guest?: boolean; refetchInterval?: number } = {},
) => {
  const mounted = useMounted();
  const userId = useSessionStore((state) => state.activeUserId);
  return useQuery({
    queryKey: santaKeys.detail(id ?? ""),
    queryFn: () => getSantaGame(id ?? ""),
    enabled: mounted && (guest || Boolean(userId)) && Boolean(id),
    refetchInterval,
  });
};

// Сколько желаний каждого своего вишлиста в бюджете игры — подпись строк
// выбора «Какой вишлист увидит твой Санта» (spec-multi-wishlists §4.8).
// Желания — те же запросы, что у чипов «Моего вишлиста» (кэш общий), цены —
// тот же кэш товаров, что у мини-бирок. Запросы — только при выборе
// (enabled): с одним вишлистом его нет. undefined — ещё не посчитано.
export const useWishesInBudget = (
  lists: readonly WishlistSummary[],
  budget: null | number,
  enabled: boolean,
): ReadonlyMap<string, number | undefined> => {
  const mounted = useMounted();
  const userId = useSessionStore((state) => state.activeUserId);
  const on = enabled && mounted && Boolean(userId);
  // undefined — желания вишлиста ещё не пришли.
  const itemsOf = useQueries({
    queries: lists.map((list) => ({
      queryKey: wishlistKeys.mine(list.id),
      queryFn: () => getMyWishlist(list.id),
      enabled: on,
    })),
    combine: (results) =>
      results.map((result) =>
        result.data?.items
          .filter((item) => item.status === "active")
          .map((item): ChoiceItem =>
            item.source.kind === "product"
              ? { kind: "product", productId: item.source.productId }
              : { kind: "custom", custom: item.source.custom },
          ),
      ),
  });
  const productIds = [
    ...new Set(
      itemsOf.flatMap((items) =>
        (items ?? []).flatMap((item) =>
          item.kind === "product" ? [item.productId] : [],
        ),
      ),
    ),
  ];
  const prices = useQueries({
    queries: productIds.map((id) => ({
      queryKey: catalogKeys.product(id),
      queryFn: () => getProduct(id),
      enabled: on,
      staleTime: Infinity,
    })),
    combine: (results) =>
      new Map(
        productIds.map((id, index): [string, null | number | undefined] => {
          const result = results[index];
          // Товар убрали из каталога или не загрузился — не в бюджете:
          // Санта не поймёт, уложится ли (как inSantaBudget без цены).
          if (result?.isError) return [id, null];
          return [id, result?.data?.priceMin];
        }),
      ),
  });
  return new Map(
    lists.map((list, index) => {
      const items = itemsOf[index];
      return [
        list.id,
        budget !== null && items
          ? wishesInBudgetOf(items, budget, (id) => prices.get(id))
          : undefined,
      ];
    }),
  );
};
