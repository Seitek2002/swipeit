"use client";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { useRouter } from "next/navigation";

import { useQueryClient } from "@tanstack/react-query";

import { DECK_GUIDE_DESCRIPTION, useDeckGuide } from "@/features/deck-guide";
import { defaultChoice } from "@/features/product-details";
import {
  SwipeDeck,
  type SwipeDeckHandle,
  type SwipeDirection,
} from "@/features/swipe-deck";

import {
  GiftCardSkeleton,
  type Product,
  type ProductFilters,
  cheapestOffer,
} from "@/entities/product";
import {
  noteWishlistUse,
  readRecentWishlists,
  readWishTargetSeen,
  useActiveWishlist,
  useWishlistSummary,
  writeWishTargetSeen,
} from "@/entities/wishlist";

import {
  type SwipeContext,
  type SwipeDecision,
  getFeed,
  getMe,
  markHintSeen,
  pickKeys,
  undoSwipe,
  userKeys,
  wishlistKeys,
} from "@/shared/api";
import { INTEREST_LABELS, ROUTES } from "@/shared/config";
import { withBasePath } from "@/shared/lib/base-path";
import { copyText } from "@/shared/lib/dom";
import { formatPrice } from "@/shared/lib/format";
import {
  preloadPlan,
  useImageStatus,
  usePreloadImages,
} from "@/shared/lib/image-cache";
import {
  useIdlePreloadHold,
  usePreloadWhenIdle,
  usePreloaderDone,
  usePreloaderHold,
} from "@/shared/lib/preloader";
import { useConnectionStatus } from "@/shared/lib/realtime";
import { cn } from "@/shared/lib/utils";
import { Button, EmptyState, toast } from "@/shared/ui";

import {
  addedToast,
  cardMenuOf,
  readySheetOf,
  restartDeckSwipes,
  sendDeckSwipe,
  tasteToastTiming,
  wishTargetNotice,
} from "../model";
import { GiftCard } from "./GiftCard";
import { RIBBON_HEIGHT, RIBBON_SEGMENTS, WishRibbon } from "./WishRibbon";
import {
  CardMenuSheet,
  WishlistCreateSheet,
  WishlistReadySheet,
  preloadDeckSheets,
} from "./lazy-sheets";

// Что экран остановленной колоды может сделать сам (ux-9 NJ02): есть ли что
// вернуть «Вернуть» и «Выбрать заново» — колода с начала, а unpick сначала
// уходят в «Мимо». true — колода начата заново.
export type StoppedDeck = {
  canUndo: boolean;
  restart: (unpick: readonly string[]) => Promise<boolean>;
};

type Props = {
  context?: SwipeContext;
  // Главная кнопка в конце колоды (NG01): «Отправить выбор (1)» над «Начать
  // заново» — в ленте «Выбери подарок сам».
  endAction?: ReactNode;
  filters: ProductFilters;
  hidePrices?: boolean;
  // В ленте «Выбери подарок сам» (T10) нет ленты вишлиста и банта.
  hideRibbon?: boolean;
  onEditFilters?: () => void;
  // Свайп засчитан — например, для счётчика «Хочу» в ссылке-фильтре.
  onLike?: (product: Product, direction: SwipeDirection) => void;
  // Любой свайп: например, свернуть плашку Санты над колодой (Y03).
  onSwipe?: () => void;
  // «Хочу» отменён: «Вернуть» или свайп не сохранился — для того же счётчика.
  onUnlike?: (product: Product) => void;
  // Плашка «куда летят «Хочу»» (spec §4.3, UX-аудит WL07): в ряду ленты
  // прогресса, а после порога — на её месте. Высоты над колодой не
  // добавляет.
  ribbonPill?: ReactNode;
  // Колода остановлена — вместо карточек этот экран, свайпать нечего (лимит
  // «Сколько можно выбрать» в ссылке-фильтре). «Вернуть» остаётся: вернул
  // карточку — колода снова идёт, если родитель снял остановку. Функция —
  // экрану нужно знать, есть ли «Вернуть», и уметь начать заново (NJ02).
  stopped?: ((deck: StoppedDeck) => ReactNode) | ReactNode;
};

const DECISIONS: Record<SwipeDirection, SwipeDecision> = {
  left: "pass",
  right: "like",
  up: "superlike",
};

const PAGE_SIZE = 10;
// Бант рисуется 0.6 с и пару раз качается — шторка открывается после него.
const BOW_DURATION_MS = 1400;
// Шторка уезжает 220 мс (DESIGN.md §6 sheet): карточка улетает и следующая
// шторка открывается после неё.
const SHEET_EXIT_MS = 230;
// «В „Для дома“» из меню ждёт свой улёт не дольше этого: не дождался
// (колода была занята) — следующий «Хочу» уйдёт в главный, как обычно.
const TARGET_TTL_MS = 2000;

type ListTarget = { id: string; name: string };

// Экран остановки из функции родителя — отдельным компонентом: функция
// получает обработчики колоды, а вызывать её прямо в рендере колоды нельзя.
const StoppedSlot = ({
  render,
  ...deck
}: StoppedDeck & { render: (deck: StoppedDeck) => ReactNode }) => render(deck);

const contextKeyOf = (context: SwipeContext) =>
  context.kind === "self" ? "self" : `pick:${context.requestId}`;

const isLike = (direction: SwipeDirection) => direction !== "left";

// «Экономия трафика» в браузере — окно предзагрузки уже (TECH_SPEC §6).
const saveData = () =>
  typeof navigator !== "undefined" &&
  Boolean(
    (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection?.saveData,
  );

// Колода подарков (TASKS T07) на движке SwipeDeck: лента из /catalog/feed с
// дозагрузкой, решения в /swipes, «Вернуть», конец колоды, лента вишлиста.
//
// Очередь карточек — локальное состояние колоды (TECH_SPEC §9): это не копия
// ответа сервера, а то, что ещё лежит на столе. Сервер — источник правды о
// свайпах; колода только убирает и возвращает карточки.
export const GiftDeck = ({
  filters,
  context = { kind: "self" },
  hidePrices = false,
  hideRibbon = false,
  onEditFilters,
  onLike,
  onSwipe,
  onUnlike,
  endAction,
  ribbonPill,
  stopped,
}: Props) => {
  usePreloadWhenIdle(preloadDeckSheets);
  const queryClient = useQueryClient();
  const router = useRouter();
  const summary = useWishlistSummary();
  const lists = useActiveWishlist();
  const deckRef = useRef<SwipeDeckHandle>(null);
  // Нет связи с ноутбуком (lan) — колода неактивна, чтобы ни один свайп не
  // потерялся (DESIGN.md §8.11).
  const offline = useConnectionStatus() === "offline";
  const contextKey = contextKeyOf(context);

  const [queue, setQueue] = useState<Product[]>([]);
  const [history, setHistory] = useState<
    Array<{ direction: SwipeDirection; product: Product }>
  >([]);
  const [status, setStatus] = useState<
    "error" | "exhausted" | "idle" | "loading"
  >("loading");
  const [likes, setLikes] = useState<null | number>(null);
  const [drawingBow, setDrawingBow] = useState(false);
  const [readyOpen, setReadyOpen] = useState(false);
  // Шторка «Вишлист готов» открыта (или откроется после банта) — тост вкуса
  // ждёт её (NG08). Ref: читают колбэки ответа свайпа.
  const readyOpenRef = useRef(false);
  const tastePending = useRef(false);
  // Тост «Добавлено в «…»» этого экрана: тост вкуса его не перебивает, а
  // ждёт (T30, 3.17). cancelTasteWait — отмена ожидания при уходе с экрана.
  const listToastId = useRef<null | number>(null);
  const cancelTasteWait = useRef<(() => void) | undefined>(undefined);

  // Запросы свайпов — строго по очереди: «Вернуть» не должно обогнать сам
  // свайп (у мока случайная задержка 150–450 ms).
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  function enqueue<T>(task: () => Promise<T>) {
    const run = chain.current.then(task);
    chain.current = run.catch(() => undefined);
    return run;
  }
  // Номер «поколения» колоды: смена фильтров отбрасывает ответы старых.
  const epoch = useRef(0);
  const loading = useRef(false);
  const variants = useRef<Record<string, Record<string, string>>>({});
  const swipedRef = useRef<Product[]>([]);
  const bowTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Меню ⋮ на карточке (spec-multi-wishlists §4.4): чьё открыто, для кого
  // создаём вишлист, куда уйдёт ближайший «Хочу» этой карточки.
  const [menuFor, setMenuFor] = useState<null | Product>(null);
  const [createFor, setCreateFor] = useState<null | Product>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const pendingTarget = useRef<
    (ListTarget & { at: number; productId: string }) | null
  >(null);
  const menuTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  // Стол и история для таймера шторки и «Отменить» в тосте: они живут
  // дольше рендера.
  const latest = useRef({ history, queue });
  useEffect(() => {
    latest.current = { history, queue };
  });

  useEffect(
    () => () => {
      clearTimeout(bowTimer.current);
      clearTimeout(menuTimer.current);
      cancelTasteWait.current?.();
    },
    [],
  );

  // Лента над колодой — по желаниям в «Хочу», свои тоже (TECH_SPEC §6).
  const likeCount = likes ?? summary.wishCount;
  // Пока вишлист не пришёл — тоже: скелетон ленты в HTML её уже показал
  // (DESIGN.md §6 «Прелоадер»), и колода не прыгает вверх-вниз на 30px.
  const showRibbon =
    !hideRibbon && (!summary.isLoaded || !summary.shareUnlocked || drawingBow);
  // Ряд над колодой: лента или плашка на её месте — тосты встают под него.
  const topRow = showRibbon || Boolean(ribbonPill);
  const toastBelow = topRow ? RIBBON_HEIGHT : undefined;

  const loadMore = useCallback(
    async (current: Product[], reset = false) => {
      if (loading.current && !reset) return;
      loading.current = true;
      const myEpoch = epoch.current;
      try {
        const page = await getFeed({
          filters,
          context: contextKey,
          limit: PAGE_SIZE,
          // И карточки на столе, и уже свайпнутые в этой колоде: свайп мог
          // ещё не дойти до сервера, и лента вернула бы его повторно.
          exclude: [...current, ...swipedRef.current].map(
            (product) => product.id,
          ),
        });
        if (myEpoch !== epoch.current) return;
        setQueue((queueNow) => {
          const known = new Set(queueNow.map((product) => product.id));
          return [
            ...queueNow,
            ...page.items.filter((product) => !known.has(product.id)),
          ];
        });
        setStatus(page.total <= page.items.length ? "exhausted" : "idle");
      } catch {
        if (myEpoch === epoch.current) setStatus("error");
      } finally {
        if (myEpoch === epoch.current) loading.current = false;
      }
    },
    [filters, contextKey],
  );

  // Новые фильтры — колода заново. Сброс состояния — во время рендера
  // (а не в эффекте): иначе на кадр мелькнула бы старая колода.
  const deckKey = `${contextKey}:${JSON.stringify(filters)}`;
  const [shownKey, setShownKey] = useState(deckKey);
  // Карточка с обучающим слоем (см. ниже useDeckGuide).
  const [guideId, setGuideId] = useState<null | string>(null);
  if (shownKey !== deckKey) {
    setShownKey(deckKey);
    setQueue([]);
    setHistory([]);
    setStatus("loading");
    // Новая колода — слой ложится на её первую карточку (UX-аудит G08):
    // раньше он оставался «приклеенным» к товару старой колоды, а под
    // фильтром «до 2 000 сом» того товара нет — и подсказок не было нигде.
    setGuideId(null);
  }

  useEffect(() => {
    epoch.current += 1;
    loading.current = false;
    swipedRef.current = [];
    // Запуск в следующей задаче: эффект не меняет состояние синхронно, а
    // двойной вызов эффекта в StrictMode не даёт двух запросов.
    const timer = setTimeout(() => void loadMore([], true), 0);
    return () => clearTimeout(timer);
  }, [loadMore]);

  // Обучающая карточка (DESIGN.md §7 DeckGuide) — обычная первая карточка
  // ленты, пока подсказка deck_guide не отмечена. Слой «приклеен» к товару:
  // смена верхней карточки его не переносит, а новая колода (фильтры) — да.
  const guide = useDeckGuide();
  const top = queue[0];
  if (guide.active && guideId === null && top) setGuideId(top.id);
  if (!guide.active && guideId !== null) setGuideId(null);

  // Прелоадер уходит, когда первая карточка готова целиком — с декодированным
  // фото, без «мигания» пустой рамки (DESIGN.md §6). Пустая порция или ошибка
  // тоже отпускают: экран покажет своё состояние. Фото — из того же кеша, что
  // и карточка: одна загрузка.
  const firstImage = queue[0]?.images[0]?.src;
  const firstStatus = useImageStatus(
    firstImage ? withBasePath(firstImage) : undefined,
  );
  const [firstScreenShown, setFirstScreenShown] = useState(false);
  const firstScreenReady =
    firstScreenShown ||
    firstStatus === "ready" ||
    firstStatus === "error" ||
    status === "error" ||
    (status === "exhausted" && queue.length === 0);
  if (firstScreenReady && !firstScreenShown) setFirstScreenShown(true);
  usePreloaderHold("feed", !firstScreenReady);
  // Чанки шторок при простое — только после фото первой карточки (T32): даже
  // если прелоадер ушёл по пределу 4 с, сеть у фото не отнимаем.
  useIdlePreloadHold("feed", !firstScreenReady);

  // Окно предзагрузки фото (TECH_SPEC §6 «Предзагрузка фото колоды»): верхняя
  // карточка — все фото, две следующие — по два первых, последняя
  // свайпнутая — в памяти для «Вернуть». Пока виден прелоадер — только
  // обложка первой карточки.
  const preloaderDone = usePreloaderDone();
  const [topPhoto, setTopPhoto] = useState<{ id: string; index: number }>();
  const topIndex = topPhoto?.id === top?.id ? (topPhoto?.index ?? 0) : 0;
  const plan = preloaderDone
    ? preloadPlan(queue, topIndex, saveData())
    : firstImage
      ? [firstImage]
      : [];
  const lastSwiped = history[history.length - 1]?.product;
  usePreloadImages(
    "deck",
    plan.map((src) => withBasePath(src)),
    lastSwiped?.images.map((item) => withBasePath(item.src)) ?? [],
  );

  // Свой вишлист или счётчик выбора по ссылке-фильтру — что задел свайп.
  const refreshAfterSwipe = () =>
    void queryClient.invalidateQueries({
      queryKey: context.kind === "self" ? wishlistKeys.all : pickKeys.all,
    });

  // Тост «вкус сложился» (DESIGN.md §8.2) — один раз, когда из лайков
  // впервые вывелись хотя бы 2 интереса. Колода при этом не перемешивается:
  // новый порядок начнётся со следующей порции.
  const tasteToastShown = useRef(false);
  const showTasteToast = () => {
    // Сервер отвечает «пора», пока тост не отмечен (TECH_SPEC §6 «Вкус»):
    // в этой колоде показываем его один раз.
    if (tasteToastShown.current) return;
    tasteToastShown.current = true;
    void queryClient
      .fetchQuery({ queryKey: userKeys.me(), queryFn: getMe, staleTime: 0 })
      .then((me) => {
        // Не больше двух интересов и без многоточия: «…: гаджеты и мода»
        // (DESIGN.md §6, UX-аудит M2).
        const labels = me.inferredInterests
          .slice(0, 2)
          .map((id) =>
            (INTEREST_LABELS as Record<string, string | undefined>)[
              id
            ]?.toLocaleLowerCase("ru"),
          )
          .filter(Boolean);
        if (labels.length === 0) return;
        // «гаджеты и мода»; если в названии уже есть «и» («кофе и чай») —
        // через запятую: «уют дома, кофе и чай».
        const joiner = labels.some((label) => label?.includes(" и "))
          ? ", "
          : " и ";
        toast(`Подстроили ленту под твои «Хочу»: ${labels.join(joiner)}`, {
          tone: "info",
          // Ниже ленты «Ещё N — и можно отправить»: не закрывать её.
          below: toastBelow,
          action: {
            label: "Поправить",
            onClick: () => router.push(`${ROUTES.PROFILE}#likes`),
          },
        });
        markHintSeen("taste_toast").then(
          (user) => queryClient.setQueryData(userKeys.me(), user),
          // Отметка не дошла — тост мог бы повториться, свайп не страдает.
          () => undefined,
        );
      })
      .catch(() => undefined);
  };

  const handleNeedMore = () => {
    if (status === "idle" && !stoppedScreen) void loadMore(queue);
  };

  // Первый «Хочу» после смены главного — тост один раз на устройстве
  // (spec §4.3). Дальше ориентир — плашка над колодой.
  const noticeWishTarget = () => {
    if (!lists.enabled || context.kind !== "self") return;
    const seen = readWishTargetSeen();
    const notice = wishTargetNotice(seen, lists.activeId, lists.hasMany);
    if (notice.seen && notice.seen !== seen) writeWishTargetSeen(notice.seen);
    noteWishlistUse(lists.activeId);
    if (notice.show && lists.active) {
      listToastId.current = toast(addedToast(lists.active.name), {
        below: toastBelow,
      });
    }
  };

  // Куда ушёл этот «Хочу»: вишлист из меню карточки или главный (null).
  const takeTarget = (product: Product, direction: SwipeDirection) => {
    const pending = pendingTarget.current;
    pendingTarget.current = null;
    return pending &&
      pending.productId === product.id &&
      direction === "right" &&
      Date.now() - pending.at < TARGET_TTL_MS
      ? pending
      : null;
  };

  // «Отменить» в тосте — только пока это последний свайп: свайпнул дальше —
  // карточку возвращает «Вернуть», как обычно.
  const undoIfLast = (productId: string) => {
    const { history: done } = latest.current;
    const last = done[done.length - 1];
    if (last?.product.id === productId) deckRef.current?.undo();
  };

  const handleDecision = (product: Product, direction: SwipeDirection) => {
    // Обучающая карточка улетела в любую сторону — слоя больше нет нигде.
    if (product.id === guideId) guide.done();
    const target = takeTarget(product, direction);
    onSwipe?.();
    setQueue((current) => current.filter((item) => item.id !== product.id));
    setHistory((current) => [...current, { product, direction }]);
    swipedRef.current = [...swipedRef.current, product];
    const myEpoch = epoch.current;
    if (isLike(direction)) {
      setLikes((count) => (count ?? summary.wishCount) + 1);
      onLike?.(product, direction);
      if (target) {
        noteWishlistUse(target.id);
        listToastId.current = toast(addedToast(target.name), {
          below: toastBelow,
          action: { label: "Отменить", onClick: () => undoIfLast(product.id) },
        });
      } else {
        noticeWishTarget();
      }
    }
    // Подробности карточки показывают первый вариант выбранным («Мне
    // подойдёт: чёрный, M») — его и сохраняем, если человек ничего не менял.
    const variantChoice =
      variants.current[product.id] ??
      (product.variants?.length ? defaultChoice(product.variants) : undefined);
    enqueue(() =>
      sendDeckSwipe({
        productId: product.id,
        decision: DECISIONS[direction],
        context,
        variantChoice,
        wishlistId: target?.id,
      }),
    ).then(
      (response) => {
        setLikes(response.wishCount);
        const unlocking = Boolean(response.shareJustUnlocked) && !hideRibbon;
        const taste = tasteToastTiming({
          listToastShowing:
            listToastId.current !== null &&
            toast.isShowing(listToastId.current),
          sheetOpen: readyOpenRef.current,
          tasteJustFormed:
            Boolean(response.tasteJustFormed) && context.kind === "self",
          unlocking,
        });
        if (taste === "now") showTasteToast();
        if (taste === "after-toast") {
          cancelTasteWait.current?.();
          cancelTasteWait.current = toast.whenIdle(showTasteToast);
        }
        if (taste === "after-sheet") tastePending.current = true;
        if (unlocking) {
          readyOpenRef.current = true;
          setDrawingBow(true);
          bowTimer.current = setTimeout(() => {
            setDrawingBow(false);
            setReadyOpen(true);
          }, BOW_DURATION_MS);
        }
        refreshAfterSwipe();
      },
      () => {
        // Колода уже другая (новые фильтры, «Начать заново») — не подбрасывать
        // в неё карточку из старой.
        if (myEpoch !== epoch.current) return;
        toast("Не получилось сохранить. Карточка вернулась", { tone: "error" });
        setQueue((current) => [product, ...current]);
        setHistory((current) =>
          current.filter((entry) => entry.product.id !== product.id),
        );
        if (isLike(direction)) {
          setLikes((count) => Math.max(0, (count ?? 1) - 1));
          onUnlike?.(product);
        }
      },
    );
  };

  const handleUndo = () => {
    const last = history[history.length - 1];
    if (!last) return null;
    setHistory((current) => current.slice(0, -1));
    // Вернувшаяся карточка показывает вариант по умолчанию — и сохранится он
    // же, а не выбранный до свайпа.
    delete variants.current[last.product.id];
    setQueue((current) => [last.product, ...current]);
    if (isLike(last.direction)) {
      setLikes((count) => Math.max(0, (count ?? 1) - 1));
      onUnlike?.(last.product);
    }
    enqueue(() => undoSwipe(context)).then(
      (response) => {
        setLikes(response.wishCount);
        refreshAfterSwipe();
      },
      () => toast("Не получилось вернуть", { tone: "error" }),
    );
    return { key: last.product.id, direction: last.direction };
  };

  // «В „Для дома“» (spec §4.4) = «Хочу» в этот вишлист: шторка уезжает,
  // карточка улетает вправо той же анимацией, что «Хочу» с кнопки. Главный
  // не меняется.
  const sendTo = (product: Product, list: ListTarget) => {
    clearTimeout(menuTimer.current);
    menuTimer.current = setTimeout(() => {
      // Сверху уже другая карточка — не отправлять её вместо этой.
      if (latest.current.queue[0]?.id !== product.id) return;
      pendingTarget.current = {
        ...list,
        productId: product.id,
        at: Date.now(),
      };
      deckRef.current?.swipe("right");
    }, SHEET_EXIT_MS);
  };

  const handleMenuSend = (product: Product, list: ListTarget) => {
    setMenuFor(null);
    sendTo(product, { id: list.id, name: list.name });
  };

  // «В новый вишлист…»: шторка создания (не главный, решение В7), потом —
  // как «В „…“».
  const handleMenuCreate = (product: Product) => {
    setMenuFor(null);
    setCreateFor(product);
    clearTimeout(menuTimer.current);
    menuTimer.current = setTimeout(() => setCreateOpen(true), SHEET_EXIT_MS);
  };

  // Ссылка самого дешёвого оффера (spec §4.4, решение В6): страницы товара у
  // нас нет. Копируем сразу по тапу — буфер обмена требует жеста.
  const handleMenuCopy = (product: Product) => {
    setMenuFor(null);
    void copyText(cheapestOffer(product).url).then((ok) =>
      toast(ok ? "Ссылка скопирована" : "Не получилось скопировать", {
        tone: ok ? "success" : "error",
        below: toastBelow,
      }),
    );
  };

  // unpick — «Выбрать заново» на пределе выбора (NJ02): эти «Хочу» тоже
  // снимаются. Не вышло — статус прежний: на столе то, что было.
  const handleRestart = (unpick: readonly string[] = []) => {
    const before = status;
    setStatus("loading");
    return enqueue(() => restartDeckSwipes(context, unpick)).then(
      () => {
        epoch.current += 1;
        setHistory([]);
        // Колода — с начала: и остаток стола под экраном остановки тоже.
        setQueue([]);
        // Иначе лента исключила бы всё, что свайпнули в этой колоде, и
        // «Начать заново» вернуло бы пустой стол.
        swipedRef.current = [];
        if (unpick.length > 0) refreshAfterSwipe();
        void loadMore([], true);
        return true;
      },
      () => {
        setStatus(before);
        // Часть «Мимо» могла дойти — счётчик выбора перечитаем.
        if (unpick.length > 0) refreshAfterSwipe();
        toast("Не получилось начать заново", { tone: "error" });
        return false;
      },
    );
  };

  const stoppedScreen =
    typeof stopped === "function" ? (
      <StoppedSlot
        render={stopped}
        canUndo={history.length > 0}
        restart={handleRestart}
      />
    ) : (
      stopped
    );

  const empty =
    status === "loading" || status === "idle" ? (
      <GiftCardSkeleton />
    ) : status === "error" ? (
      <EmptyState
        title="Не получилось загрузить подарки. Проверь связь и попробуй ещё раз."
        action={
          <Button
            variant="secondary"
            onClick={() => {
              setStatus("loading");
              void loadMore([], true);
            }}
          >
            Попробовать ещё раз
          </Button>
        }
      />
    ) : (
      <EmptyState
        title="В этих фильтрах подарки закончились"
        action={
          <>
            {endAction}
            {onEditFilters && (
              <Button variant="secondary" onClick={onEditFilters}>
                Изменить фильтры
              </Button>
            )}
            <Button
              variant={endAction ? "secondary" : "ghost"}
              onClick={() => void handleRestart()}
            >
              Начать заново
            </Button>
          </>
        }
      />
    );

  // Пустой стол: «Вернуть» прибита к низу колоды (bottom-4, 40 px). Кнопки
  // EmptyState держим выше неё — на 360×640 «Отправить выбор» налезала на
  // «Вернуть» (ux-8 NH01): отступ снизу на ряд «Вернуть» и 16 px зазора.
  // Не влезло — прокрутка внутри стола, верх не обрезается. Скелетон —
  // как был.
  const aboveUndo = (node: ReactNode) => (
    <div
      className={cn(
        "flex h-full w-full flex-col overflow-y-auto",
        history.length > 0 && "pb-[72px]",
      )}
    >
      <div className="my-auto w-full">{node}</div>
    </div>
  );
  const deckEmpty =
    stoppedScreen !== undefined && stoppedScreen !== null
      ? aboveUndo(stoppedScreen)
      : status === "loading" || status === "idle"
        ? empty
        : aboveUndo(empty);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {showRibbon ? (
        <WishRibbon
          likes={drawingBow ? RIBBON_SEGMENTS : likeCount}
          drawingBow={drawingBow}
          onBowDone={() => undefined}
          trailing={ribbonPill}
        />
      ) : (
        ribbonPill && (
          <div className="flex h-[30px] flex-none items-center px-5">
            {ribbonPill}
          </div>
        )
      )}
      <SwipeDeck
        handleRef={deckRef}
        items={stoppedScreen ? [] : queue}
        getKey={(product) => product.id}
        getLabel={(product) =>
          hidePrices
            ? product.title
            : `${product.title}, ${formatPrice(product.priceMin, product.priceMax)}`
        }
        getDescription={(product) =>
          product.id === guideId ? DECK_GUIDE_DESCRIPTION : undefined
        }
        renderPhotoCard={(product) => (
          <GiftCard
            product={product}
            guide={product.id === guideId}
            onOpenMenu={
              context.kind === "self" &&
              cardMenuOf(lists, product.offers.length > 0).shown
                ? () => setMenuFor(product)
                : undefined
            }
            hidePrices={hidePrices}
            pickMode={context.kind === "pick"}
            onPhotoChange={(index) => setTopPhoto({ id: product.id, index })}
            onVariantChange={(choice) => {
              variants.current[product.id] = choice;
            }}
          />
        )}
        disabled={offline}
        onDecision={handleDecision}
        onUndo={handleUndo}
        canUndo={history.length > 0}
        onNeedMore={handleNeedMore}
        announce={(product, direction) =>
          direction === "left"
            ? `Мимо: ${product.title}`
            : direction === "up" && context.kind === "self"
              ? `Очень хочу: ${product.title}`
              : context.kind === "self"
                ? `Добавлено в вишлист: ${product.title}`
                : `Выбрано: ${product.title}`
        }
        empty={deckEmpty}
      />
      {context.kind === "self" && (
        <CardMenuSheet
          open={menuFor !== null}
          product={menuFor}
          menu={cardMenuOf(
            lists,
            (menuFor?.offers.length ?? 0) > 0,
            menuFor ? readRecentWishlists() : [],
          )}
          onClose={() => setMenuFor(null)}
          onSend={handleMenuSend}
          onCreate={handleMenuCreate}
          onCopy={handleMenuCopy}
        />
      )}
      {context.kind === "self" && lists.enabled && (
        <WishlistCreateSheet
          open={createOpen}
          // Из меню карточки новый не главный (решение В7): человек кладёт
          // туда один подарок.
          makeActive={false}
          onClose={() => {
            setCreateOpen(false);
            setCreateFor(null);
          }}
          onCreated={(list) => {
            if (createFor) sendTo(createFor, { id: list.id, name: list.name });
          }}
        />
      )}
      <WishlistReadySheet
        open={readyOpen}
        content={readySheetOf({
          hasMany: lists.hasMany,
          listCount: summary.activeCount,
          listName: lists.active?.name,
          wishCount: summary.wishCount,
        })}
        onClose={() => {
          setReadyOpen(false);
          readyOpenRef.current = false;
          // «Свайпать дальше» — теперь можно сказать, что лента подстроилась.
          if (tastePending.current) {
            tastePending.current = false;
            showTasteToast();
          }
        }}
      />
    </div>
  );
};
