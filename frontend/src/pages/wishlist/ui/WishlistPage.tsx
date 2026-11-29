"use client";

import { useEffect, useId, useState } from "react";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import { ChevronRight, Gift, MoreVertical, Plus, Share2 } from "lucide-react";
import { Reorder, motion, useReducedMotion } from "motion/react";

import { AppHeader } from "@/widgets/app-header";

import { NAME_CAPTIONS, NameForm, useRequireName } from "@/features/ask-name";
import {
  FriendBirthdayCard,
  ReminderBanner,
  useListReminder,
} from "@/features/date-reminder";
import {
  GivenSheet,
  type ItemAction,
  ItemActionsSheet,
  type ItemDisplay,
  NoteSheet,
  VariantSheet,
  type WishlistPick,
  WishlistPickSheet,
  useDeleteItem,
  useReorder,
  useRestoreItem,
  useUpdateItem,
} from "@/features/wishlist-edit";
import { useSentReminder, useWasSent } from "@/features/wishlist-share";

import type { Product } from "@/entities/product";
import { useSantaGames } from "@/entities/santa-game";
import { useFriends } from "@/entities/user";
import {
  type Wishlist,
  type WishlistItem,
  type WishlistSummary,
  markWishTargetChanged,
  useActivateWishlist,
  useDeleteWishlist,
  useGivingCount,
  useOpenWishlist,
  usePrefetchWishlist,
  useWishlists,
} from "@/entities/wishlist";

import {
  DEFAULT_WISHLIST_NAME,
  type Occasion,
  WISHLIST_ERRORS,
  isApiError,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { useAppMode } from "@/shared/lib/app-status";
import { clock, useClockOffset } from "@/shared/lib/clock";
import { isPastDate, occasionLabel, pluralize } from "@/shared/lib/format";
import { usePreloadWhenIdle } from "@/shared/lib/preloader";
import { cn } from "@/shared/lib/utils";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Screen,
  ScreenBody,
  SegmentedControl,
  Skeleton,
  buttonClassName,
  lazySheet,
  toast,
} from "@/shared/ui";

import {
  activatedToast,
  canPickListFor,
  deleteListDialog,
  emptyListText,
  listDeletedToast,
  listHref,
  santaChangeAction,
  wishlistRowOf,
} from "../model";
import {
  GivenHintBanner,
  ReservationNote,
  useHideReservationCount,
} from "./OwnerNotices";
import { ThanksSheet } from "./ThanksSheet";
import { WishRow, useItemDisplay } from "./WishRow";
import { WishlistSettingsSheet } from "./WishlistSettingsSheet";
import { NewListChip, WishlistTabs } from "./WishlistTabs";

// Шторки отправки, своего желания, нового вишлиста и «Предложить выбрать
// подарок» — отдельными чанками (T31): до первого тапа они не нужны. Чанки
// подтягиваются при простое после прелоадера или при первом касании
// (preloadSheets, T32), так что шторки открываются с первого тапа.
const WishlistShareSheet = lazySheet(() =>
  import("@/features/wishlist-share").then(
    (module) => module.WishlistShareSheet,
  ),
);
const CustomWishSheet = lazySheet(() =>
  import("@/features/custom-wish").then((module) => module.CustomWishSheet),
);
const WishlistCreateSheet = lazySheet(() =>
  import("@/features/wishlist-edit").then(
    (module) => module.WishlistCreateSheet,
  ),
);
const FriendPickSheet = lazySheet(() =>
  import("@/widgets/friend-pick-sheet").then(
    (module) => module.FriendPickSheet,
  ),
);
const preloadSheets = () => {
  WishlistShareSheet.preload();
  CustomWishSheet.preload();
  WishlistCreateSheet.preload();
  FriendPickSheet.preload();
};

// Порог отправки: 5 желаний в «Хочу», свои тоже (TECH_SPEC §6).
const UNLOCK_WISHES = 5;

type Tab = "given" | "want";
type Target = {
  display: ItemDisplay;
  item: WishlistItem;
  product?: Product;
};
type Sheet = Target & { type: "given" | "menu" | "note" | "variant" };

const byOrder = (a: WishlistItem, b: WishlistItem) => a.order - b.order;

// «Мой вишлист» (DESIGN.md §8.3).
export const WishlistPage = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Какой вишлист открыт (spec-multi-wishlists §4.1): ?list=, без него —
  // главный. С выключенным флагом — всегда главный («Общий»), как раньше.
  const listParam = searchParams?.get("list") ?? null;
  const open = useOpenWishlist(listParam);
  const { data, isLoading, isError, refetch } = open.query;
  const friends = useFriends();
  // Список — вместе с карточкой дня рождения друга (auto-tasks V02): друзья
  // приходили позже вишлиста, карточка вставала сверху, и список прыгал
  // (CLS 0,3 на 360×640). Пока друзья грузятся впервые — скелетон.
  const waitingFriends = friends.fetchStatus === "fetching" && !friends.data;
  // Ряд вишлистов — по той же причине: он встаёт над списком. Не пришёл
  // (ошибка) — экран без ряда, как с одним вишлистом.
  const waitingLists = useWishlists().isLoading;
  const waiting = waitingFriends || waitingLists;
  const ready = Boolean(data) && !waiting;
  const row = wishlistRowOf(open, data?.wishCount ?? 0);
  const openId = open.listId;
  const openSummary = open.summary;
  const openIsDefault =
    data?.wishlist?.isDefault ?? openSummary?.isDefault ?? true;
  const defaultList = open.lists.find((list) => list.isDefault);
  const prefetch = usePrefetchWishlist();
  const activate = useActivateWishlist();
  const deleteList = useDeleteWishlist();
  // Ссылка в демо — снимок: после удаления у друзей она откроется (WL12).
  const mode = useAppMode();
  const snapshotLinks = mode !== null && mode !== "remote";
  // Игры, где Санта видит удаляемый вишлист (SantaMe.wishlist), — для
  // ConfirmDialog (WL02).
  const santaGames = useSantaGames().data ?? [];
  const reduceMotion = useReducedMotion();
  const baseId = useId();
  const panelId = `${baseId}-panel`;
  const tabId = (id: string) => `${baseId}-tab-${id}`;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleting, setDeleting] = useState<null | WishlistSummary>(null);
  // Вишлист, который удаляем отсюда: его «не найден» — не ошибка.
  const [removedId, setRemovedId] = useState<null | string>(null);
  const reorder = useReorder();
  const updateItem = useUpdateItem();
  const deleteItem = useDeleteItem();
  const restoreItem = useRestoreItem();

  const [tab, setTab] = useState<Tab>("want");
  const giving = useGivingCount();
  const now = clock.at(useClockOffset());
  const [sheet, setSheet] = useState<null | Sheet>(null);
  // «Переместить / Скопировать в другой вишлист» (spec §4.2).
  const [pick, setPick] = useState<null | WishlistPick>(null);
  // Строка, открытая свайпом: открытой бывает только одна.
  const [swipeOpenId, setSwipeOpenId] = useState<null | string>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // «Сказать спасибо» дарителю (P14).
  const [thanks, setThanks] = useState<{
    item: WishlistItem;
    title: string;
  } | null>(null);
  // «Предложить выбрать» из карточки дня рождения друга (P03).
  const [pickFriend, setPickFriend] = useState<{
    birthday: string;
    name: string;
  } | null>(null);
  // Повод напоминания: «Отправить вишлист» в баннере открывает шторку сразу
  // с ним (DESIGN.md §7 ReminderBanner).
  const [shareOccasion, setShareOccasion] = useState<Occasion | undefined>();
  // Баннер — над вишлистом с этим поводом, иначе над главным (spec §4.6).
  const reminder = useListReminder(openId);
  // Вишлист не менялся с последней отправки — напоминание прячем; менялся, а
  // ссылка в демо — снимок, — просим отправить новую (UX-аудит G06).
  const sent = useSentReminder(data);
  const reminderShown = Boolean(reminder) && sent !== "hidden";
  // Имя увидят друзья (DESIGN.md §8.4 шаг 1): нет его — NameSheet первым
  // шагом шторки отправки; NAME_REQUIRED от сервера — поверх и повтор.
  const requireName = useRequireName(NAME_CAPTIONS.wishlist);
  usePreloadWhenIdle(preloadSheets);
  // «Да, подарили» из подсказки после повода — та же шторка, что в меню.
  const [hintItem, setHintItem] = useState<null | WishlistItem>(null);
  // Порядок во время перетаскивания — локально; с «сервера» — когда не тащим.
  const [dragOrder, setDragOrder] = useState<{
    normal: string[];
    top: string[];
  } | null>(null);

  const items = data?.items ?? [];
  const active = items.filter((item) => item.status === "active").sort(byOrder);
  const given = items.filter((item) => item.status === "given").sort(byOrder);
  const top = active.filter((item) => item.priority === "top");
  const normal = active.filter((item) => item.priority === "normal");
  const topIds = dragOrder?.top ?? top.map((item) => item.id);
  const normalIds = dragOrder?.normal ?? normal.map((item) => item.id);
  const byId = new Map(active.map((item) => [item.id, item]));

  const unlocked = Boolean(data?.meta.shareUnlockedAt);

  // «Отправить вишлист» из «Вишлист готов» ведёт сюда с ?share=1 — шторка
  // отправки открывается сразу (PRD §7, сценарий 2). Параметр снимаем, чтобы
  // «Назад» и перезагрузка не открывали её снова. ?list= оставляем.
  // Ждём и ряд вишлистов: с какого шага открыть шторку, зависит от него
  // (UX-аудит WL06).
  const shareRequested = searchParams?.get("share") === "1";
  const [shareHandled, setShareHandled] = useState(false);
  if (shareRequested && ready && !shareHandled) {
    setShareHandled(true);
    if (unlocked) {
      setShareOccasion(undefined);
      setShareOpen(true);
    }
  }
  useEffect(() => {
    if (shareRequested && shareHandled)
      router.replace(
        listParam
          ? `${ROUTES.WISHLIST}?list=${encodeURIComponent(listParam)}`
          : ROUTES.WISHLIST,
      );
  }, [shareRequested, shareHandled, router, listParam]);

  // Открытого вишлиста нет (удалили на другом телефоне, старая ссылка из
  // Санты) — на главный. Удалённый отсюда ведёт дальше сам.
  useEffect(() => {
    if (!open.missing || listParam === removedId) return;
    toast(WISHLIST_ERRORS.notFound, { tone: "info" });
    router.replace(ROUTES.WISHLIST);
  }, [open.missing, listParam, removedId, router]);

  const openList = (id: string) =>
    router.replace(listHref(id, open.activeId), { scroll: false });

  const makeMain = (list: Pick<WishlistSummary, "id" | "name">) =>
    activate.mutate(list.id, {
      onSuccess: () => toast(activatedToast(list.name)),
      onError: () =>
        toast("Не получилось. Попробуй ещё раз", { tone: "error" }),
    });

  // Новый вишлист открывается сразу; стал главным — он и есть «без ?list=».
  const handleCreated = (list: Wishlist, madeMain: boolean) =>
    router.replace(listHref(list.id, madeMain ? list.id : open.activeId), {
      scroll: false,
    });

  // Удаление (spec §2.7): желания переехали в «Общий» — его и открываем.
  // Тост один: что поменялось для «Хочу» и Санты (WL02).
  const handleDelete = () => {
    if (!deleting || deleteList.isPending) return;
    const target = deleting;
    const wasMain = open.activeId === target.id;
    // Остался один вишлист — Санте выбирать не из чего (WM07).
    const listsLeft = open.lists.filter((list) => list.id !== target.id).length;
    setRemovedId(target.id);
    deleteList.mutate(target.id, {
      onSuccess: (response) => {
        setDeleting(null);
        // Первый «Хочу» скажет, куда они теперь летят (§4.3).
        if (wasMain) markWishTargetChanged();
        toast(
          listDeletedToast({
            defaultName: defaultList?.name ?? DEFAULT_WISHLIST_NAME,
            isMain: wasMain,
            name: target.name,
            santaGames: (response.santaGames ?? []).map((game) => game.title),
          }),
          {
            // «Поменять» — сразу выбрать, что увидит Санта (OR02).
            action: santaChangeAction(
              response.santaGames ?? [],
              listsLeft,
              (href) => router.push(href),
            ),
          },
        );
        if (defaultList) {
          const nextActive = wasMain ? defaultList.id : open.activeId;
          router.replace(listHref(defaultList.id, nextActive), {
            scroll: false,
          });
        } else router.replace(ROUTES.WISHLIST);
      },
      onError: (error) => {
        setRemovedId(null);
        toast(
          isApiError(error)
            ? error.message
            : "Не получилось удалить вишлист. Попробуй ещё раз",
          { tone: "error" },
        );
      },
    });
  };

  // Из шторки настроек следующая выезжает, когда та уехала.
  const afterSettings = (next: () => void) => {
    setSettingsOpen(false);
    setTimeout(next, 230);
  };

  const emptyText = emptyListText(open.isMain);
  const deletingSent = useWasSent(
    deleting && { id: deleting.id, isDefault: deleting.isDefault },
  );
  const deleteText = deleting
    ? deleteListDialog({
        defaultName: defaultList?.name ?? DEFAULT_WISHLIST_NAME,
        isMain: deleting.id === open.activeId,
        name: deleting.name,
        santaGames: santaGames
          .filter((game) => game.me?.wishlist?.id === deleting.id)
          .map((game) => game.game.title),
        sent: deletingSent,
        snapshotLinks,
        // Как на чипе — «Хочу»; подаренные отдельно (WM05). Открытый — по
        // самим желаниям: счётчики сводки могли не успеть.
        ...(deleting.id === openId
          ? {
              given: given.length,
              wishes: active.length,
            }
          : {
              given: deleting.givenCount,
              wishes: deleting.activeCount,
            }),
      })
    : null;
  const hideCount = useHideReservationCount(open.enabled ? openId : undefined);
  const likesLeft = Math.max(0, UNLOCK_WISHES - (data?.wishCount ?? 0));
  // «Без даты» — строки повода нет (DESIGN.md §8.3, §8.4). Повод прошёл —
  // так и пишем, а не «на Новый год, 31 декабря» в феврале (W03).
  const meta = data?.meta.occasion;
  const occasion =
    meta?.kind === "just_because"
      ? ""
      : meta?.date && isPastDate(meta.date, now)
        ? "Повод прошёл — выбери новый при отправке"
        : occasionLabel(meta, now);

  const commitOrder = (nextTop = topIds, nextNormal = normalIds) => {
    setDragOrder(null);
    const ids = [...nextTop, ...nextNormal];
    const current = [...top, ...normal].map((item) => item.id);
    if (ids.join() !== current.join())
      reorder.mutate([...ids, ...given.map((item) => item.id)]);
  };

  const move = (item: WishlistItem, delta: -1 | 1) => {
    const group = item.priority === "top" ? [...topIds] : [...normalIds];
    const index = group.indexOf(item.id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= group.length) return;
    [group[index], group[target]] = [group[target] ?? item.id, item.id];
    if (item.priority === "top") commitOrder(group, normalIds);
    else commitOrder(topIds, group);
  };

  const handleShare = () => {
    setShareOccasion(undefined);
    setShareOpen(true);
  };

  // Одно действие и из меню ⋮, и из свайпа по строке. Из меню следующая
  // шторка выезжает, когда меню уехало (delay), из свайпа — сразу.
  const runAction = (action: ItemAction, current: Target, delay: number) => {
    const { item } = current;
    const later = (open: () => void) =>
      delay > 0 ? setTimeout(open, delay) : open();
    if (action === "note" || action === "variant" || action === "given") {
      later(() => setSheet({ ...current, type: action }));
    } else if (action === "top") {
      updateItem.mutate({
        id: item.id,
        patch: { priority: item.priority === "top" ? "normal" : "top" },
      });
    } else if (action === "up" || action === "down") {
      move(item, action === "up" ? -1 : 1);
    } else if (action === "delete") {
      deleteItem.mutate(item);
    } else if (action === "restore") {
      restoreItem.mutate(item.id);
    } else if (action === "thanks") {
      const title = current.display?.title ?? "";
      later(() => setThanks({ item, title }));
    } else if (action === "move" || action === "copy") {
      later(() => setPick({ item, mode: action, fromId: openId }));
    }
  };

  const handleAction = (action: ItemAction) => {
    const current = sheet;
    setSheet(null);
    if (current) runAction(action, current, 230);
  };

  const swipeProps = (item: WishlistItem) => ({
    swipeOpen: swipeOpenId === item.id,
    onSwipeOpenChange: (open: boolean) =>
      setSwipeOpenId((id) => (open ? item.id : id === item.id ? null : id)),
    onSwipeAction: (
      action: ItemAction,
      target: WishlistItem,
      display: ItemDisplay,
      product?: Product,
    ) => runAction(action, { item: target, display, product }, 0),
  });

  const openMenu = (
    item: WishlistItem,
    display: ItemDisplay,
    product?: Product,
  ) => setSheet({ type: "menu", item, display, product });

  const groupIds = sheet?.item.priority === "top" ? topIds : normalIds;
  const sheetIndex = sheet ? groupIds.indexOf(sheet.item.id) : -1;
  // Пока виден баннер напоминания, его «Отправить вишлист» — главная кнопка,
  // липкую прячем (DESIGN.md §7 ReminderBanner): мандарин на экране один.
  const showFooter =
    !(reminderShown && unlocked) && tab === "want" && active.length > 0;

  const renderGroup = (ids: string[], key: "normal" | "top") => (
    <Reorder.Group
      axis="y"
      values={ids}
      onReorder={(next: string[]) =>
        setDragOrder({
          top: key === "top" ? next : topIds,
          normal: key === "normal" ? next : normalIds,
        })
      }
      className="flex flex-col gap-2.5"
    >
      {ids.map((id) => {
        const item = byId.get(id);
        return item ? (
          <WishRow
            key={id}
            item={item}
            hasManyLists={open.hasMany}
            reorderable
            onMenu={openMenu}
            onDragEnd={() => commitOrder()}
            {...swipeProps(item)}
          />
        ) : null;
      })}
    </Reorder.Group>
  );

  return (
    <Screen>
      <AppHeader
        title="Мой вишлист"
        actions={
          (row.shown || unlocked) && (
            <>
              {row.shown && (
                <IconButton
                  label="Настроить вишлист"
                  onClick={() => setSettingsOpen(true)}
                >
                  <MoreVertical aria-hidden size={22} strokeWidth={1.75} />
                </IconButton>
              )}
              {/* Пустой вишлист не отправить (spec §2.8) — кнопки нет. */}
              {unlocked && !(row.shown && ready && active.length === 0) && (
                <IconButton label="Отправить вишлист" onClick={handleShare}>
                  <Share2 aria-hidden size={22} strokeWidth={1.75} />
                </IconButton>
              )}
            </>
          )
        }
      />
      <ScreenBody
        className={cn(showFooter && "pb-[calc(var(--tabbar-space)+96px)]")}
      >
        {row.shown && (
          <WishlistTabs
            lists={open.lists}
            activeId={open.activeId}
            openId={openId}
            canCreate={row.canCreate}
            panelId={panelId}
            tabId={tabId}
            onSelect={openList}
            onPrefetch={(id) => prefetch(id === open.activeId ? undefined : id)}
            onCreate={() => setCreateOpen(true)}
          />
        )}
        {row.createOnly && (
          // Вишлист один — ни чипа, ни ⋮: только путь ко второму (В1, NG03).
          <div className="flex px-5 py-1">
            <NewListChip onCreate={() => setCreateOpen(true)} />
          </div>
        )}
        <motion.div
          // Другой вишлист — список плавно появляется (150 мс), экран не
          // переезжает: как переключение табов (DESIGN.md §7 TabBar).
          key={listParam ?? "main"}
          id={row.shown ? panelId : undefined}
          role={row.shown ? "tabpanel" : undefined}
          aria-labelledby={row.shown && openId ? tabId(openId) : undefined}
          initial={row.shown && !reduceMotion ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.15 }}
        >
          {occasion && (
            <p
              className={cn(
                "text-title-3 text-paper px-5",
                row.shown && "mt-1",
              )}
            >
              {occasion}
            </p>
          )}
          <SegmentedControl
            className="mx-5 mt-4"
            label="Вишлист"
            value={tab}
            onChange={setTab}
            options={[
              { value: "want", label: `Хочу ${active.length}` },
              { value: "given", label: `Подарили ${given.length}` },
            ]}
          />
          {giving > 0 && (
            // Свои брони у друзей — на виду (W04): кто вернётся через неделю
            // купить подарок, иначе искал бы их в «Профиль → Друзья».
            <Link
              href={`${ROUTES.FRIENDS}#giving`}
              className="text-caption text-rose mx-5 mt-3 flex min-h-11 items-center gap-1.5"
            >
              <Gift aria-hidden size={16} strokeWidth={1.75} />Я дарю:{" "}
              {pluralize(giving, ["подарок", "подарка", "подарков"])}
              <ChevronRight aria-hidden size={16} strokeWidth={1.75} />
            </Link>
          )}

          {(isLoading || (data && waiting) || open.missing) && (
            <div className="flex flex-col gap-2.5 px-5 pt-4">
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton
                  key={index}
                  tone="paper"
                  className="h-20 rounded-[18px]"
                />
              ))}
            </div>
          )}

          {isError && !open.missing && (
            <EmptyState
              className="pt-10"
              title="Не получилось загрузить вишлист."
              action={
                <Button variant="secondary" onClick={() => void refetch()}>
                  Попробовать ещё раз
                </Button>
              }
            />
          )}

          {ready && data && tab === "want" && active.length > 0 && (
            <ReservationNote
              data={data}
              wishlistId={open.enabled ? openId : undefined}
              // При двух вишлистах и больше переключатель — в ⋮ (NG03).
              withToggle={!row.shown}
            />
          )}
          {/* «Отправить вишлист» в баннере — только когда отправка открыта
            (5 «Хочу»), иначе он вёл бы в ошибку FORBIDDEN. */}
          {data &&
            tab === "want" &&
            reminder &&
            reminderShown &&
            unlocked &&
            active.length > 0 && (
              <div className="px-5 pt-3">
                <ReminderBanner
                  reminder={reminder}
                  stale={sent === "stale"}
                  onSend={(active) => {
                    setShareOccasion(
                      active.kind === "birthday"
                        ? { kind: "birthday" }
                        : active.kind === "new_year"
                          ? { kind: "new_year" }
                          : { kind: "important", dateId: active.dateId },
                    );
                    setShareOpen(true);
                  }}
                />
              </div>
            )}
          {/* День рождения друга — ниже своего напоминания (auto-tasks P03). */}
          {ready && data && tab === "want" && (
            <FriendBirthdayCard
              className="mx-5 mt-3"
              onPick={(friend) =>
                setPickFriend({
                  name: friend.name,
                  // "YYYY-MM-DD" ближайшего наступления → "MM-DD".
                  birthday: friend.date.slice(5),
                })
              }
            />
          )}
          {ready && data && tab === "want" && (
            <GivenHintBanner data={data} onGiven={setHintItem} />
          )}

          {ready && data && tab === "want" && (
            <div className="flex flex-col gap-2.5 px-5 pt-4">
              {active.length === 0 && row.shown && !openIsDefault ? (
                // Пустой свой вишлист (spec §4.1): не главный — «Свайпать в
                // этот вишлист» делает его главным и ведёт в ленту.
                <EmptyState
                  className="pt-6 pb-4"
                  title={emptyText.title}
                  action={
                    open.isMain || !openSummary ? (
                      <Link
                        href={ROUTES.GIFTS}
                        className={buttonClassName({ variant: "primary" })}
                      >
                        {emptyText.action}
                      </Link>
                    ) : (
                      <Button
                        onClick={() => {
                          makeMain(openSummary);
                          router.push(ROUTES.GIFTS);
                        }}
                      >
                        {emptyText.action}
                      </Button>
                    )
                  }
                />
              ) : active.length === 0 ? (
                <EmptyState
                  className="pt-6 pb-4"
                  title="Пока пусто. Свайпай вправо то, что хочешь: с пяти желаний вишлист можно отправить друзьям."
                  action={
                    <Link
                      href={ROUTES.GIFTS}
                      className={buttonClassName({ variant: "primary" })}
                    >
                      Смотреть подарки
                    </Link>
                  }
                />
              ) : (
                <>
                  {topIds.length > 0 && renderGroup(topIds, "top")}
                  {normalIds.length > 0 && renderGroup(normalIds, "normal")}
                </>
              )}
              <button
                type="button"
                onClick={() => setCustomOpen(true)}
                className="text-rose flex h-14 items-center justify-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-[rgb(255_241_243/0.28)] text-[15px] leading-5 font-semibold"
              >
                <Plus aria-hidden size={20} strokeWidth={1.75} />
                Своё желание
              </button>
            </div>
          )}

          {ready && data && tab === "given" && (
            <div className="px-5 pt-4">
              {given.length === 0 ? (
                <EmptyState
                  className="pt-6"
                  title="Здесь будут подарки, которые тебе уже подарили"
                />
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {given.map((item) => (
                    <WishRow
                      key={item.id}
                      item={item}
                      hasManyLists={open.hasMany}
                      reorderable={false}
                      onMenu={openMenu}
                      {...swipeProps(item)}
                    />
                  ))}
                </ul>
              )}
            </div>
          )}
        </motion.div>
      </ScreenBody>

      {showFooter && (
        <div className="from-velvet pointer-events-none absolute inset-x-0 bottom-0 z-30 bg-linear-to-t from-60% to-transparent px-5 pt-7 pb-[calc(var(--tabbar-space)-8px)]">
          <Button
            size="lg"
            className="pointer-events-auto"
            disabled={!unlocked}
            onClick={handleShare}
          >
            Отправить вишлист
          </Button>
          {!unlocked && (
            <p className="text-caption text-rose mt-2 text-center">
              Ещё {pluralize(likesLeft, ["желание", "желания", "желаний"])} — и
              можно отправить
            </p>
          )}
        </div>
      )}

      <ItemActionsSheet
        item={sheet?.type === "menu" ? sheet.item : null}
        display={sheet?.display}
        hasVariants={Boolean(sheet?.product?.variants?.length)}
        canMoveUp={sheetIndex > 0}
        canMoveDown={sheetIndex >= 0 && sheetIndex < groupIds.length - 1}
        // Только когда есть куда: с одним вишлистом пунктов нет (T30, 3.8).
        canPickList={canPickListFor(open)}
        onAction={handleAction}
        onClose={() => setSheet(null)}
      />
      <NoteSheet
        item={sheet?.type === "note" ? sheet.item : null}
        onClose={() => setSheet(null)}
      />
      <VariantSheet
        item={sheet?.type === "variant" ? sheet.item : null}
        product={sheet?.product}
        onClose={() => setSheet(null)}
      />
      <WishlistPickSheet pick={pick} onClose={() => setPick(null)} />
      <GivenSheet
        item={sheet?.type === "given" ? sheet.item : null}
        display={sheet?.display}
        onClose={() => setSheet(null)}
        onThanks={(item, title) => setThanks({ item, title })}
      />
      <CustomWishSheet
        open={customOpen}
        onClose={() => setCustomOpen(false)}
        wishlistId={open.enabled ? openId : undefined}
        // Вишлистов несколько — куда добавляем, называем (WL11).
        listName={open.hasMany ? openSummary?.name : undefined}
      />
      <WishlistSettingsSheet
        hideCount={Boolean(data?.meta.hideReservationCount)}
        onHideCountChange={hideCount}
        list={settingsOpen ? (openSummary ?? null) : null}
        lists={open.lists}
        isMain={open.isMain}
        limitReached={row.limitReached}
        onClose={() => setSettingsOpen(false)}
        onActivate={makeMain}
        onCreate={() => afterSettings(() => setCreateOpen(true))}
        onDelete={(list) => afterSettings(() => setDeleting(list))}
      />
      <WishlistCreateSheet
        open={createOpen}
        // С экрана вишлиста новый сразу главный (решение владельца В7).
        makeActive
        onClose={() => setCreateOpen(false)}
        onCreated={handleCreated}
      />
      <ConfirmDialog
        open={deleting !== null}
        variant="danger"
        title={deleteText?.title ?? ""}
        description={deleteText?.description}
        confirmLabel="Удалить"
        isLoading={deleteList.isPending}
        onConfirm={handleDelete}
        onClose={() => setDeleting(null)}
      />
      <ThanksSheet
        item={thanks?.item ?? null}
        title={thanks?.title ?? ""}
        withWishlistLink={unlocked}
        onClose={() => setThanks(null)}
      />
      {pickFriend !== null && (
        <FriendPickSheet
          friendName={pickFriend.name}
          friendBirthday={pickFriend.birthday}
          open
          onClose={() => setPickFriend(null)}
        />
      )}
      <WishlistShareSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        wishlist={data}
        wishlistId={open.enabled ? openId : undefined}
        initialOccasion={shareOccasion}
        nameStep={
          requireName.needsName ? (
            <NameForm caption={NAME_CAPTIONS.wishlist} />
          ) : undefined
        }
        onShareError={requireName.handleError}
      />
      {requireName.sheet}
      {hintItem && (
        <HintGivenSheet
          key={hintItem.id}
          item={hintItem}
          onClose={() => setHintItem(null)}
          onThanks={(item, title) => setThanks({ item, title })}
        />
      )}
    </Screen>
  );
};

// Шторка «Тебе это подарили?» для желания из подсказки после повода: данные
// для мини-бирки собираются так же, как в списке.
const HintGivenSheet = ({
  item,
  onClose,
  onThanks,
}: {
  item: WishlistItem;
  onClose: () => void;
  onThanks: (item: WishlistItem, title: string) => void;
}) => {
  const { display } = useItemDisplay(item);
  return (
    <GivenSheet
      item={item}
      display={display}
      onClose={onClose}
      onThanks={onThanks}
    />
  );
};
