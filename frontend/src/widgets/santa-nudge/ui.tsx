"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { useRouter } from "next/navigation";

import { Gift, X } from "lucide-react";

import { useProducts } from "@/entities/product";
import {
  type SantaNudge,
  santaNudgeListId,
  santaWishlistNudge,
  useSantaGames,
} from "@/entities/santa-game";
import {
  type WishlistItem,
  useActivateWishlist,
  useActiveWishlist,
  useMyWishlist,
  useWishlistsItems,
} from "@/entities/wishlist";

import { ROUTES } from "@/shared/config";
import { formatPrice } from "@/shared/lib/format";
import { useSessionStore } from "@/shared/store";
import { Chip, IconButton, toast } from "@/shared/ui";

import { santaCollectToast } from "./model";

type NudgeState = {
  // Данные ещё не пришли (игры, ряд, желания выбранных вишлистов): плашку не
  // показываем, а тост «увидит эти желания» не путает загрузку с «хватает».
  loading: boolean;
  nudge: null | SantaNudge;
};

const activeOf = (items: readonly WishlistItem[] | undefined) =>
  (items ?? []).filter((item) => item.status === "active");

// Моя игра Санты, где мне мало желаний в бюджете (auto-tasks-pm-3 R06), —
// по вишлисту, выбранному для этой игры (spec-multi-wishlists §2.9): так же
// считает сервер. Один вишлист — главный, как раньше. Желания — те же
// запросы, что у чипов «Моего вишлиста» (кэш общий, свайп его обновляет).
const useSantaNudgeState = (): NudgeState => {
  const meId = useSessionStore((state) => state.activeUserId);
  const games = useSantaGames();
  const lists = useActiveWishlist();
  const wishlist = useMyWishlist();
  const chosenIds = lists.hasMany
    ? [
        ...new Set(
          (games.data ?? []).flatMap((summary) => {
            if (!meId || !summary.game.participantIds.includes(meId)) return [];
            const id = santaNudgeListId(summary, lists.lists);
            return id ? [id] : [];
          }),
        ),
      ]
    : [];
  const chosenItems = useWishlistsItems(chosenIds, chosenIds.length > 0);
  const itemsOf = (listId: string | undefined) =>
    listId ? chosenItems.get(listId) : wishlist.data?.items;
  const active = [undefined, ...chosenIds].flatMap((id) =>
    activeOf(itemsOf(id)),
  );
  const products = useProducts([
    ...new Set(
      active.flatMap((item) =>
        item.source.kind === "product" ? [item.source.productId] : [],
      ),
    ),
  ]);
  if (
    !games.data ||
    !wishlist.data ||
    !lists.isLoaded ||
    chosenIds.some((id) => !chosenItems.get(id))
  ) {
    return { loading: true, nudge: null };
  }
  const nudge = santaWishlistNudge(games.data, meId, {
    activeId: lists.activeId,
    lists: lists.lists,
    pricesOf: (listId) =>
      activeOf(itemsOf(listId)).map((item) =>
        item.source.kind === "product"
          ? (products.get(item.source.productId)?.priceMin ?? null)
          : (item.source.custom.priceMin ??
            item.source.custom.priceMax ??
            null),
      ),
  });
  return { loading: false, nudge };
};

export const useSantaNudge = (): null | SantaNudge =>
  useSantaNudgeState().nudge;

const HIDDEN_KEY = "swipeit:santa-nudge-hidden";
// Игры, где полный текст плашки уже показали сам (первый показ, Y03).
const INTRO_KEY = "swipeit:santa-nudge-intro";
const FULL_TEXT_MS = 3000;

const readHidden = (): null | string => {
  try {
    return window.sessionStorage.getItem(HIDDEN_KEY);
  } catch {
    return null;
  }
};

// Первый показ плашки этой игры: отмечаем сразу — перезагрузка его не
// повторит. Хранилища нет — показываем, как впервые.
const takeFirstShow = (gameId: string): boolean => {
  try {
    const raw = window.localStorage.getItem(INTRO_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    const seen = Array.isArray(list) ? list : [];
    if (seen.includes(gameId)) return false;
    window.localStorage.setItem(
      INTRO_KEY,
      JSON.stringify([...seen, gameId].slice(-20)),
    );
    return true;
  } catch {
    return true;
  }
};

type Options = {
  // Верхняя граница бюджета в фильтрах «Подарков» (null — без границы).
  budgetMax: null | number;
  // null — снять границу («Вернуть» после «Собрать», OS03).
  onBudget: (max: null | number) => void;
};

type SantaNudgeBannerApi = {
  // Плашка над колодой: одна строка, не выше 56 px (Y03).
  banner: ReactNode;
  // Свёрнуть до иконки в шапке — после первого свайпа.
  collapse: () => void;
  // Иконка в шапке, пока плашка свёрнута.
  headerAction: ReactNode;
};

// Плашка Санты над колодой «Подарков» (R06, UX-аудит Y03): одна строка
// «🎁 Санта: до 2 000 сом» — бюджет чипом, пока фильтр не включён, и
// крестик (до конца сессии). Название игры — только в полном тексте
// (auto-tasks-ux-8 OS10): офисное название длинное, и «Для «Офис 2…»:» в
// строке ничего не говорило. Полный текст — в первый показ и по нажатию на
// строку, на 3 секунды, поверх колоды: карточка не сжимается. После первого
// свайпа плашка сворачивается до иконки в шапке. Когда желаний в бюджете
// стало достаточно — тост с возвратом к игре.
export const useSantaNudgeBanner = ({
  budgetMax,
  onBudget,
}: Options): SantaNudgeBannerApi => {
  const router = useRouter();
  const { loading, nudge } = useSantaNudgeState();
  const lists = useActiveWishlist();
  const activate = useActivateWishlist();
  const fullId = useId();
  const [hidden, setHidden] = useState<null | string>(() =>
    typeof window === "undefined" ? null : readHidden(),
  );
  const [collapsed, setCollapsed] = useState(false);
  const [fullShown, setFullShown] = useState(false);
  const fullTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const showFull = () => {
    clearTimeout(fullTimer.current);
    setFullShown(true);
    fullTimer.current = setTimeout(() => setFullShown(false), FULL_TEXT_MS);
  };
  const hideFull = () => {
    clearTimeout(fullTimer.current);
    setFullShown(false);
  };
  useEffect(() => () => clearTimeout(fullTimer.current), []);

  const visible = Boolean(nudge) && hidden !== nudge?.gameId;
  const gameId = visible ? nudge?.gameId : undefined;
  // Первый показ плашки этой игры — полный текст сам, на 3 секунды. Решение
  // «первый ли» — в ref: повторный запуск эффекта (StrictMode) его не теряет.
  const intro = useRef<{ first: boolean; gameId: string } | null>(null);
  useEffect(() => {
    if (!gameId) return;
    if (intro.current?.gameId !== gameId) {
      intro.current = { gameId, first: takeFirstShow(gameId) };
    }
    if (!intro.current.first) return;
    const timer = setTimeout(() => {
      intro.current = { gameId, first: false };
      setFullShown(true);
      clearTimeout(fullTimer.current);
      fullTimer.current = setTimeout(() => setFullShown(false), FULL_TEXT_MS);
    }, 0);
    return () => clearTimeout(timer);
  }, [gameId]);

  // Подсказка была и пропала — в бюджете уже три желания. Текст короткий:
  // на 360 px «Вернуться к игре» съедала строку, и он обрезался (Y03).
  const last = useRef<null | SantaNudge>(null);
  useEffect(() => {
    if (loading) return;
    const was = last.current;
    last.current = nudge;
    if (was && !nudge) {
      toast(`Твой Санта в «${was.title}» увидит эти желания`, {
        action: {
          label: "К игре",
          onClick: () => router.push(ROUTES.SANTA_GAME(was.gameId)),
        },
      });
    }
  }, [loading, nudge, router]);

  const collapse = () => {
    if (collapsed) return;
    hideFull();
    setCollapsed(true);
  };

  if (!nudge || !visible) {
    return { banner: null, collapse, headerAction: null };
  }

  const budget = formatPrice(nudge.budget);
  // Санта видит не главный вишлист (spec-multi-wishlists §2.9): «Хочу» из
  // ленты туда не попадут — вместо чипа бюджета «Собрать «День рождения»».
  const chosen = nudge.list;
  // Фильтр уже не дороже бюджета игры — чип продублировал бы пилюлю
  // «до 2 000 сом ×» под плашкой.
  const budgetOn = budgetMax !== null && budgetMax <= nudge.budget;

  // «Собрать «День рождения»» (auto-tasks-ux-8 OS03): остаёмся в ленте —
  // «Хочу» теперь летят в выбранный в игре вишлист (как переключатель над
  // колодой), и фильтр «до 2 000 сом». «Вернуть» в тосте — прежний главный
  // и прежний фильтр. Раньше кнопка уводила в «Мой вишлист», где собирать
  // нечем, а свайп вправо по-прежнему уходил в главный.
  const collect = (list: { id: string; name: string }) => {
    const previousId = lists.activeId;
    const previousMax = budgetMax;
    activate.mutate(list.id, {
      onSuccess: () => {
        if (!budgetOn) onBudget(nudge.budget);
        toast(santaCollectToast(list.name, budget), {
          action: {
            label: "Вернуть",
            onClick: () => {
              if (previousId && previousId !== list.id) {
                activate.mutate(previousId);
              }
              onBudget(previousMax);
            },
          },
        });
      },
      onError: () =>
        toast("Не получилось. Попробуй ещё раз", { tone: "error" }),
    });
  };

  const hide = () => {
    try {
      window.sessionStorage.setItem(HIDDEN_KEY, nudge.gameId);
    } catch {
      // Без хранилища — скрываем до перезагрузки.
    }
    hideFull();
    setHidden(nudge.gameId);
  };

  const headerAction = collapsed ? (
    <IconButton
      label={`Тайный Санта «${nudge.title}»: подарки до ${budget}`}
      onClick={() => {
        setCollapsed(false);
        showFull();
      }}
    >
      <Gift
        aria-hidden
        size={22}
        strokeWidth={1.75}
        className="text-champagne"
      />
    </IconButton>
  ) : null;

  const banner = collapsed ? null : (
    <div className="relative z-20 mx-5 flex-none">
      <div className="paper rounded-paper shadow-paper flex h-12 items-center gap-1 pl-3">
        <button
          type="button"
          aria-expanded={fullShown}
          aria-controls={fullId}
          aria-describedby={fullId}
          onClick={() => (fullShown ? hideFull() : showFull())}
          className="text-ink flex h-full min-w-max flex-1 items-center gap-2 text-left text-[14px] leading-5 font-semibold"
        >
          <Gift
            aria-hidden
            size={18}
            strokeWidth={1.75}
            className="text-mandarin-ink flex-none"
          />
          {/* Без названия игры (OS10): оно — в полном тексте. */}
          <span className="flex-none">Санта:</span>
          {budgetOn && !chosen && (
            <span className="flex-none">до {budget}</span>
          )}
        </button>
        {chosen ? (
          <Chip
            className="h-8 min-w-0 flex-initial"
            aria-label={`Собрать «${chosen.name}» для Санты: «Хочу» — туда, подарки до ${budget}`}
            disabled={activate.isPending}
            onClick={() => collect(chosen)}
          >
            <span className="min-w-0 truncate">Собрать «{chosen.name}»</span>
          </Chip>
        ) : (
          !budgetOn && (
            <Chip
              className="h-8"
              aria-label={`Показать подарки до ${budget}`}
              onClick={() => onBudget(nudge.budget)}
            >
              до {budget}
            </Chip>
          )
        )}
        <button
          type="button"
          aria-label="Скрыть подсказку"
          onClick={hide}
          className="text-ink-soft grid size-11 flex-none place-items-center"
        >
          <X aria-hidden size={18} strokeWidth={1.75} />
        </button>
      </div>
      {/* Полный текст — поверх колоды, а не в плашке: карточка не прыгает. */}
      <p
        id={fullId}
        hidden={!fullShown}
        className="paper rounded-paper shadow-paper text-caption text-ink absolute inset-x-0 top-full mt-1.5 px-4 py-3"
      >
        Для Тайного Санты «{nudge.title}»: бюджет до {budget}.{" "}
        {chosen
          ? `Твой Санта увидит вишлист «${chosen.name}»`
          : "Твой Санта увидит то, что ты отметишь «Хочу»"}
      </p>
    </div>
  );

  return { banner, collapse, headerAction };
};
