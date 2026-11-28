"use client";

import {
  type QueryClient,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import {
  type CreateWishlistInput,
  type WishlistResponse,
  type WishlistsResponse,
  activateWishlist,
  createWishlist,
  deleteWishlist,
  getMyReservations,
  getOpenedWishlists,
  getUserWishlist,
  getUserWishlists,
  multiWishlistsIn,
  reservationKeys,
  santaKeys,
  updateWishlist,
  wishlistKeys,
} from "@/shared/api";
import { useAppMode } from "@/shared/lib/app-status";
import { useMounted } from "@/shared/lib/dom";
import { useSessionStore } from "@/shared/store";

import {
  isWishlistMissing,
  wishlistQuery,
  wishlistsQuery,
  wishlistsStateOf,
} from "./model";

const useSignedIn = () => {
  const mounted = useMounted();
  const userId = useSessionStore((state) => state.activeUserId);
  return mounted && Boolean(userId);
};

// Несколько вишлистов включены (флаг сборки, spec L08). До запуска вкладки —
// нет: режим ещё не известен. Хук, а не isMultiWishlistsEnabled() в рендере:
// вызов без аргументов React Compiler закэширует.
export const useMultiWishlists = (): boolean => {
  const mode = useAppMode();
  return mode !== null && multiWishlistsIn(mode);
};

// Свой вишлист: без listId — главный, как раньше. С выключенным флагом
// listId не учитываем — всегда главный («Общий»).
export const useWishlist = (listId?: string) => {
  const signedIn = useSignedIn();
  const mode = useAppMode();
  const multi = mode !== null && multiWishlistsIn(mode);
  const id = multi && listId ? listId : undefined;
  return useQuery({
    ...wishlistQuery(id),
    // Вишлист назван — ждём запуска вкладки (режим и флаг): иначе сначала
    // ушёл бы запрос главного, а потом — названного.
    enabled: signedIn && (!listId || mode !== null),
  });
};

export const useMyWishlist = () => useWishlist();

// Вишлист заранее — по касанию чипа в ряду (spec L09): пока палец
// отрывается, ответ уже в пути, и скелетон при переключении не мигает.
// Без listId — главный (ключ mine()).
export const usePrefetchWishlist = () => {
  const queryClient = useQueryClient();
  return (listId?: string) =>
    void queryClient.prefetchQuery(wishlistQuery(listId));
};

// Желания нескольких своих вишлистов — для «Уже есть» в шторке выбора
// «Переместить / Скопировать» (spec §4.2). Запросы — только пока она открыта
// (enabled); вишлистов до 10, ответы те же, что у чипов ряда (кэш общий).
export const useWishlistsItems = (
  listIds: readonly string[],
  enabled: boolean,
) => {
  const signedIn = useSignedIn();
  const multi = useMultiWishlists();
  return useQueries({
    queries: listIds.map((id) => ({
      ...wishlistQuery(id),
      enabled: enabled && signedIn && multi,
    })),
    combine: (results) =>
      new Map(listIds.map((id, index) => [id, results[index]?.data?.items])),
  });
};

// Ряд своих вишлистов и главный (GET /wishlists). Только с включённым флагом.
export const useWishlists = () => {
  const signedIn = useSignedIn();
  const multi = useMultiWishlists();
  return useQuery({ ...wishlistsQuery(), enabled: signedIn && multi });
};

// Ряд в удобном виде: главный, «больше одного», можно ли создать ещё.
export const useActiveWishlist = () =>
  wishlistsStateOf(useMultiWishlists(), useWishlists().data);

// Вишлист на экране «Мой вишлист» (spec §4.1): listParam — ?list= из адреса,
// без него — главный. missing — такого вишлиста нет (удалили, чужой id):
// экран уходит на главный.
export const useOpenWishlist = (listParam?: null | string) => {
  const state = useActiveWishlist();
  const listId = (state.enabled && listParam) || undefined;
  const query = useWishlist(listId);
  const openId = query.data?.wishlist?.id ?? listId ?? state.activeId;
  return {
    ...state,
    query,
    // id открытого: для wishlistId в запросах (своё желание, повод,
    // отправка). До ответа — из адреса или главный.
    listId: openId,
    isMain: openId !== undefined && openId === state.activeId,
    missing: Boolean(listId) && isWishlistMissing(query.error),
    summary: state.lists.find((list) => list.id === openId),
  };
};

// Мои брони у друзей — «Я дарю» (auto-tasks P02). Один запрос и кэш на
// раздел в «Друзьях», строку на «Вишлисте» и счётчик в профиле (W04).
export const useMyReservations = () => {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: reservationKeys.mine(),
    queryFn: () => getMyReservations(),
    enabled: signedIn,
  });
};

// Чьи вишлисты открывал по ссылке — «Открывал по ссылке» на «Друзьях»
// (UX-аудит X03): иначе гость, собравший свой вишлист, искал бы ссылку
// друга в чате.
export const useOpenedWishlists = () => {
  const signedIn = useSignedIn();
  return useQuery({
    queryKey: wishlistKeys.opened(),
    queryFn: getOpenedWishlists,
    enabled: signedIn,
  });
};

// Сколько подарков я ещё дарю: открытые брони.
export const useGivingCount = () =>
  (useMyReservations().data ?? []).filter((item) => !item.closed).length;

// Сводка для ленты прогресса и бейджа таба «Вишлист».
export const useWishlistSummary = () => {
  const { data } = useMyWishlist();
  return {
    // «Хочу» в главном вишлисте.
    activeCount:
      data?.items.filter((item) => item.status === "active").length ?? 0,
    // Разных подарков в «Хочу» во всех вишлистах (копия не в счёт) — порог
    // отправки (TECH_SPEC §6) и бейдж таба (spec §2.8).
    wishCount: data?.wishCount ?? 0,
    shareUnlocked: Boolean(data?.meta.shareUnlockedAt),
    isLoaded: Boolean(data),
  };
};

// Вишлист друга в гостевом виде (DESIGN.md §8.9): только активные желания.
// listId — какой из его вишлистов (spec §4.9); без него — какой открывает
// сервер.
export const useUserWishlist = (
  userId: string | undefined,
  listId?: string,
) => {
  const mounted = useMounted();
  const id = useMultiWishlists() && listId ? listId : undefined;
  return useQuery({
    queryKey: wishlistKeys.user(userId ?? "", id),
    queryFn: () => getUserWishlist(userId ?? "", { listId: id }),
    enabled: mounted && Boolean(userId),
  });
};

// Ряд непустых вишлистов друга и какой открыть первым (spec §2.10). Только
// с включённым флагом.
export const useUserWishlists = (userId: string | undefined) => {
  const mounted = useMounted();
  const multi = useMultiWishlists();
  return useQuery({
    queryKey: wishlistKeys.userLists(userId ?? ""),
    queryFn: () => getUserWishlists(userId ?? ""),
    enabled: mounted && multi && Boolean(userId),
  });
};

// ── Правка ряда: создать, переименовать, удалить, сделать главным ─────────
// Тексты успеха и ошибок — на экране (поле, тост): у шторок они разные.

const setLists = (
  queryClient: QueryClient,
  change: (data: WishlistsResponse) => WishlistsResponse,
) => {
  const previous = queryClient.getQueryData<WishlistsResponse>(
    wishlistKeys.lists(),
  );
  if (previous)
    queryClient.setQueryData(wishlistKeys.lists(), change(previous));
  return previous;
};

const restoreLists = (
  queryClient: QueryClient,
  previous: undefined | WishlistsResponse,
) => {
  if (previous) queryClient.setQueryData(wishlistKeys.lists(), previous);
};

// Главный, ряд и своё — всё под wishlist; Санта — выбранный вишлист игры
// мог смениться на «Общий».
const settleLists = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: wishlistKeys.all }),
    queryClient.invalidateQueries({ queryKey: santaKeys.all }),
  ]);

// Новый вишлист сразу в ряду (в конце): экран открывает его по ?list=, не
// дожидаясь перечитывания. makeActive — он же главный.
export const useCreateWishlist = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateWishlistInput) => createWishlist(input),
    onSuccess: (list, input) => {
      setLists(queryClient, (data) => ({
        activeId: input.makeActive ? list.id : data.activeId,
        lists: [
          ...data.lists.filter((entry) => entry.id !== list.id),
          {
            id: list.id,
            name: list.name,
            isDefault: list.isDefault,
            ...(list.occasion ? { occasion: list.occasion } : {}),
            activeCount: 0,
            givenCount: 0,
            cover: [],
          },
        ],
      }));
    },
    onSettled: () => settleLists(queryClient),
  });
};

// Переименовать: название меняется сразу в ряду и в открытом вишлисте.
export const useRenameWishlist = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      updateWishlist(id, { name }),
    onMutate: async ({ id, name }) => {
      await queryClient.cancelQueries({ queryKey: wishlistKeys.lists() });
      const next = name.trim();
      const previous = setLists(queryClient, (data) => ({
        ...data,
        lists: data.lists.map((list) =>
          list.id === id ? { ...list, name: next } : list,
        ),
      }));
      const renamed = queryClient
        .getQueriesData<WishlistResponse>({ queryKey: wishlistKeys.mine() })
        .filter(([, data]) => data?.wishlist?.id === id);
      for (const [key, data] of renamed) {
        if (!data?.wishlist) continue;
        queryClient.setQueryData(key, {
          ...data,
          wishlist: { ...data.wishlist, name: next },
        });
      }
      return { previous, renamed };
    },
    onError: (_error, _input, context) => {
      restoreLists(queryClient, context?.previous);
      for (const [key, data] of context?.renamed ?? []) {
        if (data) queryClient.setQueryData(key, data);
      }
    },
    onSettled: () => settleLists(queryClient),
  });
};

// Удалить (spec §2.7): из ряда сразу; был главным — главный «Общий».
// Желания переезжают в «Общий» на сервере — его перечитываем.
export const useDeleteWishlist = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteWishlist(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: wishlistKeys.lists() });
      const previous = setLists(queryClient, (data) => {
        const fallback = data.lists.find((list) => list.isDefault);
        return {
          activeId:
            data.activeId === id && fallback ? fallback.id : data.activeId,
          lists: data.lists.filter((list) => list.id !== id),
        };
      });
      return { previous };
    },
    onError: (_error, _id, context) =>
      restoreLists(queryClient, context?.previous),
    onSettled: () => settleLists(queryClient),
  });
};

// Сделать главным: плашка и сердце в ряду меняются сразу.
export const useActivateWishlist = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => activateWishlist(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: wishlistKeys.lists() });
      return {
        previous: setLists(queryClient, (data) => ({ ...data, activeId: id })),
      };
    },
    onError: (_error, _id, context) =>
      restoreLists(queryClient, context?.previous),
    onSuccess: (view) => queryClient.setQueryData(wishlistKeys.lists(), view),
    // Главный (ключ mine()) теперь другой вишлист — перечитываем.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: wishlistKeys.all }),
  });
};
