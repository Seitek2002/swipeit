"use client";

import {
  type QueryClient,
  type QueryKey,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";

import {
  type WishlistItem,
  type WishlistResponse,
  type WishlistsResponse,
  noteWishlistUse,
} from "@/entities/wishlist";

import {
  type MarkGivenResponse,
  copyWishlistItem,
  deleteWishlistItem,
  distinctWishCount,
  isMultiWishlistsEnabled,
  markWishlistItemGiven,
  moveWishlistItem,
  reorderWishlist,
  restoreWishlistItem,
  undeleteWishlistItem,
  updateWishlistItem,
  wishlistKeys,
} from "@/shared/api";
import { deleteCustomImage } from "@/shared/lib/dom";
import { toast } from "@/shared/ui";

type Patch = Parameters<typeof updateWishlistItem>[1];

// Куда переместить или скопировать: id и название для тоста.
export type WishlistTarget = { id: string; name: string };

type Snapshot = Array<[QueryKey, unknown]>;
type Context = { previous: Snapshot };

type ApplyOptions = {
  // Подарок не пропал у человека, а переехал (перемещение): бейдж таба и
  // порог не трогаем.
  keepWishCount?: boolean;
  // Добавка к ряду вишлистов: счётчик цели перемещения (её список не
  // открыт, и по нему разницу не посчитать).
  lists?: (data: WishlistsResponse) => WishlistsResponse;
};

type Delta = { active: number; given: number; wishes: number };

const countOf = (items: readonly WishlistItem[], status: "active" | "given") =>
  items.filter((item) => item.status === status).length;

const deltaOf = (
  before: readonly WishlistItem[],
  after: readonly WishlistItem[],
): Delta => ({
  active: countOf(after, "active") - countOf(before, "active"),
  given: countOf(after, "given") - countOf(before, "given"),
  wishes: distinctWishCount(after) - distinctWishCount(before),
});

// Оптимистичное обновление вишлиста по полному циклу (как в imbir,
// CODESTYLE §10): onMutate меняет кэш сразу → onError откатывает →
// onSettled перечитывает с «сервера». Реакция на действие — мгновенно.
//
// Несколько вишлистов (spec L08): у каждого свой ключ mine(listId), а
// главный бывает ещё и под mine(). Изменение применяется к каждому
// закэшированному вишлисту, где есть это желание; счётчики ряда (чипы) и
// wishCount (бейдж таба) сдвигаются на разницу — по одному разу на вишлист.
export const optimisticWishlist = (queryClient: QueryClient) => {
  const apply = async (
    change: (data: WishlistResponse) => WishlistResponse,
    options: ApplyOptions = {},
  ): Promise<Context> => {
    await Promise.all([
      queryClient.cancelQueries({ queryKey: wishlistKeys.mine() }),
      queryClient.cancelQueries({ queryKey: wishlistKeys.lists() }),
    ]);
    const previous: Snapshot = [];
    const deltas = new Map<string, Delta>();
    const changed = queryClient
      .getQueriesData<WishlistResponse>({ queryKey: wishlistKeys.mine() })
      .map(([key, data]) => {
        const next = data ? change(data) : data;
        if (!data || !next || next === data) return { key, data, next: data };
        const listId = data.wishlist?.id ?? JSON.stringify(key);
        if (!deltas.has(listId)) {
          deltas.set(listId, deltaOf(data.items, next.items));
        }
        return { key, data, next };
      });
    const wishes = options.keepWishCount
      ? 0
      : [...deltas.values()].reduce((sum, delta) => sum + delta.wishes, 0);
    for (const { key, data, next } of changed) {
      if (!data || !next) continue;
      const final = wishes
        ? { ...next, wishCount: Math.max(0, next.wishCount + wishes) }
        : next;
      if (final === data) continue;
      previous.push([key, data]);
      queryClient.setQueryData(key, final);
    }

    const lists = queryClient.getQueryData<WishlistsResponse>(
      wishlistKeys.lists(),
    );
    if (lists && (deltas.size > 0 || options.lists)) {
      const counted: WishlistsResponse = {
        ...lists,
        lists: lists.lists.map((list) => {
          const delta = deltas.get(list.id);
          return delta
            ? {
                ...list,
                activeCount: Math.max(0, list.activeCount + delta.active),
                givenCount: Math.max(0, list.givenCount + delta.given),
              }
            : list;
        }),
      };
      previous.push([wishlistKeys.lists(), lists]);
      queryClient.setQueryData(
        wishlistKeys.lists(),
        options.lists ? options.lists(counted) : counted,
      );
    }
    return { previous };
  };

  const rollback = (context?: Context) => {
    for (const [key, data] of context?.previous ?? []) {
      queryClient.setQueryData(key, data);
    }
  };

  const settle = () =>
    queryClient.invalidateQueries({ queryKey: wishlistKeys.all });

  return { apply, rollback, settle };
};

const mapItem = (
  data: WishlistResponse,
  id: string,
  change: (item: WishlistItem) => WishlistItem,
): WishlistResponse =>
  data.items.some((item) => item.id === id)
    ? {
        ...data,
        items: data.items.map((item) => (item.id === id ? change(item) : item)),
      }
    : data;

const removeItem = (data: WishlistResponse, id: string): WishlistResponse =>
  data.items.some((item) => item.id === id)
    ? { ...data, items: data.items.filter((item) => item.id !== id) }
    : data;

// Счётчик вишлиста в ряду на by (цель перемещения и её отмена).
const bumpList = (
  data: WishlistsResponse,
  listId: string,
  status: WishlistItem["status"],
  by: number,
): WishlistsResponse => ({
  ...data,
  lists: data.lists.map((list) =>
    list.id !== listId
      ? list
      : status === "active"
        ? { ...list, activeCount: Math.max(0, list.activeCount + by) }
        : { ...list, givenCount: Math.max(0, list.givenCount + by) },
  ),
});

// Вишлист желания по кэшу — для wishlistId в теле (порядок своего списка).
// Флаг выключен — не шлём: у человека один «Общий».
const listOfItem = (
  queryClient: QueryClient,
  id: string | undefined,
): string | undefined => {
  if (!id || !isMultiWishlistsEnabled()) return undefined;
  for (const [, data] of queryClient.getQueriesData<WishlistResponse>({
    queryKey: wishlistKeys.mine(),
  })) {
    const item = data?.items.find((entry) => entry.id === id);
    if (item?.wishlistId) return item.wishlistId;
  }
  return undefined;
};

// ── Мутации: опции без хуков (их берут хуки ниже и тесты) ────────────────

export const updateItemMutation = (queryClient: QueryClient) => {
  const { apply, rollback, settle } = optimisticWishlist(queryClient);
  return {
    mutationFn: ({ id, patch }: { id: string; patch: Patch }) =>
      updateWishlistItem(id, patch),
    onMutate: ({ id, patch }: { id: string; patch: Patch }) =>
      apply((data) =>
        mapItem(data, id, (item) => ({
          ...item,
          ...patch,
          note:
            patch.note === undefined
              ? item.note
              : patch.note.trim() || undefined,
        })),
      ),
    onError: (_error: unknown, _input: unknown, context?: Context) => {
      rollback(context);
      toast("Не получилось сохранить. Попробуй ещё раз", { tone: "error" });
    },
    onSettled: settle,
  };
};

// Новый ручной порядок: ids — все желания вишлиста в нужном порядке.
// Какого вишлиста — по самим желаниям: у каждого свой порядок (spec §2.4).
export const reorderMutation = (queryClient: QueryClient) => {
  const { apply, rollback, settle } = optimisticWishlist(queryClient);
  return {
    mutationFn: (ids: string[]) =>
      reorderWishlist(ids, { wishlistId: listOfItem(queryClient, ids[0]) }),
    onMutate: (ids: string[]) =>
      apply((data) => {
        const position = new Map(ids.map((id, index) => [id, index]));
        if (!data.items.some((item) => position.has(item.id))) return data;
        return {
          ...data,
          items: data.items
            .map((item) => ({
              ...item,
              order: position.get(item.id) ?? item.order,
            }))
            .sort((a, b) => a.order - b.order),
        };
      }),
    onError: (_error: unknown, _ids: unknown, context?: Context) => {
      rollback(context);
      toast("Не получилось поменять порядок", { tone: "error" });
    },
    onSettled: settle,
  };
};

// Удаление с «Отменить» в тосте (TASKS T08): желание возвращается на то же
// место с тем же вариантом и заметкой.
export const IMAGE_CLEANUP_MS = 6000;

export const deleteItemMutation = (queryClient: QueryClient) => {
  const { apply, rollback, settle } = optimisticWishlist(queryClient);
  return {
    mutationFn: (item: WishlistItem) => deleteWishlistItem(item.id),
    onMutate: (item: WishlistItem) =>
      apply((data) => removeItem(data, item.id)),
    onSuccess: (response: Awaited<ReturnType<typeof deleteWishlistItem>>) => {
      // imageOrphaned — служебное поле ответа, в «Отменить» его не шлём.
      const { imageOrphaned, ...removed } = response;
      // Фото своего желания удаляем, когда «Отменить» уже не нажать: тост с
      // действием живёт 5 с (или его сменил другой тост). И только если на
      // фото не ссылается копия в другом вишлисте (spec §2.6); нет поля —
      // сервер до нескольких вишлистов, копий там не бывает.
      const imageKey =
        removed.source.kind === "custom" && imageOrphaned !== false
          ? removed.source.custom.imageKey
          : undefined;
      const cleanup = imageKey
        ? setTimeout(
            () => void deleteCustomImage(imageKey).catch(() => undefined),
            IMAGE_CLEANUP_MS,
          )
        : undefined;
      toast("Желание удалено", {
        action: {
          label: "Отменить",
          onClick: () => {
            clearTimeout(cleanup);
            undeleteWishlistItem(removed)
              .then(() => settle())
              .catch(() => toast("Не получилось вернуть", { tone: "error" }));
          },
        },
      });
    },
    onError: (_error: unknown, _item: unknown, context?: Context) => {
      rollback(context);
      toast("Не получилось удалить", { tone: "error" });
    },
    onSettled: settle,
  };
};

// «Мне это подарили» отметит и копии в других вишлистах (spec §2.5, UX-аудит
// WL09): «здесь и в „Новый год“», чтобы не читалось как перенос туда.
// others — названия других вишлистов с копией (undefined — ряд не пришёл).
export const givenToastText = (others: ReadonlyArray<string | undefined>) => {
  const base = "Перенесено в «Подарили»";
  if (others.length === 0) return base;
  const [name] = others;
  if (others.length === 1) {
    return name
      ? `${base} — здесь и в «${name}»`
      : `${base} — здесь и ещё в одном вишлисте`;
  }
  // Вишлистов не больше 10 — других не больше 9: «в 2…9 вишлистах».
  return `${base} — здесь и ещё в ${others.length} вишлистах`;
};

// Подпись над кнопкой шторки «Тебе это подарили?»: отметим и копии.
export const givenCopiesCaption = (others: readonly string[]) => {
  if (others.length === 0) return undefined;
  const [name] = others;
  return others.length === 1 && name
    ? `Отметим и в «${name}»`
    : `Отметим и ещё в ${others.length} вишлистах`;
};

// Названия — из ряда вишлистов.
const givenText = (queryClient: QueryClient, item: MarkGivenResponse) => {
  const others = [
    ...new Set(
      (item.alsoGiven ?? [])
        .map((entry) => entry.wishlistId)
        .filter((id) => id !== item.wishlistId),
    ),
  ];
  const lists = queryClient.getQueryData<WishlistsResponse>(
    wishlistKeys.lists(),
  )?.lists;
  return givenToastText(
    others.map((id) => lists?.find((list) => list.id === id)?.name),
  );
};

type GivenInput = {
  given: { at: string; fromName?: string; fromUserId?: string };
  id: string;
  onThanks?: (item: WishlistItem) => void;
};

// «Мне это подарили» (DESIGN.md §8.3): тост «Перенесено в „Подарили“» с
// «Отменить» — желание встаёт на прежнее место, закрытые брони снова открыты.
// Даритель указан — вторая кнопка «Сказать спасибо» (T28): момент для
// спасибо — сразу, а не потом в меню ⋮. onThanks — в переменных мутации:
// шторка к ответу сервера уже закрыта, а её пропсы — пусты.
export const markGivenMutation = (queryClient: QueryClient) => {
  const { apply, rollback, settle } = optimisticWishlist(queryClient);
  return {
    mutationFn: ({ id, given }: GivenInput) => markWishlistItemGiven(id, given),
    onMutate: ({ id, given }: GivenInput) =>
      apply((data) =>
        mapItem(data, id, (item) => ({ ...item, status: "given", given })),
      ),
    onSuccess: (item: MarkGivenResponse, { onThanks }: GivenInput) =>
      toast(givenText(queryClient, item), {
        action: {
          label: "Отменить",
          onClick: () => {
            restoreWishlistItem(item.id, { undo: true })
              .then(() => settle())
              .catch(() => toast("Не получилось вернуть", { tone: "error" }));
          },
        },
        secondAction:
          onThanks && item.given?.fromName
            ? { label: "Сказать спасибо", onClick: () => onThanks(item) }
            : undefined,
      }),
    onError: (_error: unknown, _input: unknown, context?: Context) => {
      rollback(context);
      toast("Не получилось перенести", { tone: "error" });
    },
    onSettled: settle,
  };
};

// «Вернуть в вишлист» из вкладки «Подарили» — в начало списка, как новое
// желание (новые — первыми; номер как у сервера: на единицу меньше верхнего).
export const restoreItemMutation = (queryClient: QueryClient) => {
  const { apply, rollback, settle } = optimisticWishlist(queryClient);
  return {
    mutationFn: (id: string) => restoreWishlistItem(id),
    onMutate: (id: string) =>
      apply((data) => {
        const first = Math.min(1, ...data.items.map((item) => item.order)) - 1;
        return mapItem(data, id, (item) => ({
          ...item,
          status: "active",
          given: undefined,
          order: first,
        }));
      }),
    onSuccess: () => toast("Вернулось в вишлист"),
    onError: (_error: unknown, _id: unknown, context?: Context) => {
      rollback(context);
      toast("Не получилось вернуть", { tone: "error" });
    },
    onSettled: settle,
  };
};

type MoveInput = { item: WishlistItem; to: WishlistTarget };

// «Переместить в другой вишлист» (spec §2.4, §4.2): строка уходит из
// открытого сразу, счётчик цели в ряду растёт. Ошибка — строка на месте.
// Слили с двойником в цели — «Отменить» нет: слияние необратимо.
export const moveItemMutation = (queryClient: QueryClient) => {
  const { apply, rollback, settle } = optimisticWishlist(queryClient);
  return {
    mutationFn: ({ item, to }: MoveInput) =>
      moveWishlistItem(item.id, { wishlistId: to.id }),
    onMutate: ({ item, to }: MoveInput) =>
      apply((data) => removeItem(data, item.id), {
        keepWishCount: true,
        lists: (data) => bumpList(data, to.id, item.status, 1),
      }),
    onSuccess: (
      {
        from,
        item: moved,
        merged,
      }: Awaited<ReturnType<typeof moveWishlistItem>>,
      { to }: MoveInput,
    ) => {
      noteWishlistUse(to.id);
      if (merged) {
        toast(`Уже был в «${to.name}» — оставили один`);
        return;
      }
      toast(`Перенесено в «${to.name}»`, {
        action: {
          label: "Отменить",
          onClick: () => {
            // Обратно на прежнее место (order): строка видна сразу.
            void apply(
              (data) =>
                data.wishlist?.id === from.wishlistId &&
                !data.items.some((entry) => entry.id === moved.id)
                  ? {
                      ...data,
                      items: [
                        ...data.items,
                        {
                          ...moved,
                          wishlistId: from.wishlistId,
                          order: from.order,
                        },
                      ].sort((a, b) => a.order - b.order),
                    }
                  : // Цель не открыта — её перечитает settle; счётчик
                    // ряда сдвигаем сами (lists), без двойного счёта.
                    data,
              {
                keepWishCount: true,
                lists: (data) => bumpList(data, to.id, moved.status, -1),
              },
            ).then((context) =>
              moveWishlistItem(moved.id, {
                wishlistId: from.wishlistId,
                order: from.order,
              })
                .catch(() => {
                  rollback(context);
                  toast("Не получилось вернуть", { tone: "error" });
                })
                .finally(() => void settle()),
            );
          },
        },
      });
    },
    onError: (_error: unknown, _input: unknown, context?: Context) => {
      rollback(context);
      toast("Не получилось перенести", { tone: "error" });
    },
    onSettled: settle,
  };
};

type CopyInput = { item: WishlistItem; to: WishlistTarget };

// «Скопировать в другой вишлист» (spec §2.4, §4.2): открытый вишлист не
// меняется, поэтому без оптимистичного шага. «Отменить» удаляет копию —
// без тоста «Желание удалено».
export const copyItemMutation = (queryClient: QueryClient) => {
  const { settle } = optimisticWishlist(queryClient);
  return {
    mutationFn: ({ item, to }: CopyInput) =>
      copyWishlistItem(item.id, { wishlistId: to.id }),
    onSuccess: (
      {
        alreadyThere,
        item: copy,
      }: Awaited<ReturnType<typeof copyWishlistItem>>,
      { to }: CopyInput,
    ) => {
      if (alreadyThere) {
        toast(`Уже есть в «${to.name}»`, { tone: "info" });
        return;
      }
      noteWishlistUse(to.id);
      toast(`Скопировано в «${to.name}»`, {
        action: {
          label: "Отменить",
          onClick: () => {
            deleteWishlistItem(copy.id)
              .catch(() => toast("Не получилось отменить", { tone: "error" }))
              .finally(() => void settle());
          },
        },
      });
    },
    onError: () => toast("Не получилось скопировать", { tone: "error" }),
    onSettled: settle,
  };
};

// ── Хуки экранов ─────────────────────────────────────────────────────────

export const useUpdateItem = () =>
  useMutation(updateItemMutation(useQueryClient()));

export const useReorder = () => useMutation(reorderMutation(useQueryClient()));

export const useDeleteItem = () =>
  useMutation(deleteItemMutation(useQueryClient()));

export const useMarkGiven = () =>
  useMutation(markGivenMutation(useQueryClient()));

export const useRestoreItem = () =>
  useMutation(restoreItemMutation(useQueryClient()));

export const useMoveItem = () =>
  useMutation(moveItemMutation(useQueryClient()));

export const useCopyItem = () =>
  useMutation(copyItemMutation(useQueryClient()));
