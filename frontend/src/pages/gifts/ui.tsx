"use client";

import { useState } from "react";

import Link from "next/link";

import { AppHeader } from "@/widgets/app-header";
import {
  GiftDeck,
  GiftDeckSkeleton,
  useWishTargetBanner,
} from "@/widgets/gift-deck";
import { useSantaNudgeBanner } from "@/widgets/santa-nudge";

import { NAME_CAPTIONS, NameForm, useRequireName } from "@/features/ask-name";
import {
  ActiveFilterChips,
  FiltersButton,
  countActiveFilters,
  describeFilters,
} from "@/features/product-filters";

import { EMPTY_FILTERS, type ProductFilters } from "@/entities/product";
import { useWishlistSummary } from "@/entities/wishlist";

import { ROUTES } from "@/shared/config";
import { usePreloadWhenIdle } from "@/shared/lib/preloader";
import { useGiftFiltersStore } from "@/shared/store";
import { Bow, Screen, lazySheet } from "@/shared/ui";

// Шторки фильтров и «Отправить фильтр другу» — отдельными чанками (T31): до
// первого тапа они не нужны. Чанки подтягиваются при простое после фото
// первой карточки или при первом касании (preloadSheets, T32), так что
// открываются с первого тапа.
const FiltersSheet = lazySheet(() =>
  import("@/features/product-filters").then((module) => module.FiltersSheet),
);
const PickRequestSheet = lazySheet(() =>
  import("@/features/pick-request-create").then(
    (module) => module.PickRequestSheet,
  ),
);
const preloadSheets = () => {
  FiltersSheet.preload();
  PickRequestSheet.preload();
};
// «Отправить» в шапке ведёт на /wishlist/?share=1 — там шторка отправки
// открывается сразу. Её чанк берём заранее, пока человек ещё здесь.
const preloadShareSheet = () => {
  void import("@/features/wishlist-share").catch(() => undefined);
};
const noop = () => undefined;

// После открытия шеринга лента прогресса превращается в маленький бант-кнопку
// «Отправить» в шапке (DESIGN.md §7 WishRibbon). Ведёт сразу к отправке
// главного вишлиста, как «Вишлист готов» (ux-8 NH03).
const SendWishlistChip = () => (
  <Link
    href={`${ROUTES.WISHLIST}?share=1`}
    title="Отправить вишлист"
    className="bg-velvet-2 border-line text-paper rounded-chip relative mr-1 inline-flex h-9 items-center gap-1.5 border pr-3 pl-2 text-[13px] leading-none font-semibold before:absolute before:-inset-x-1 before:-inset-y-1.5 before:content-[''] max-[379px]:px-2.5"
  >
    <Bow className="h-[18px] w-[26px]" />
    {/* На 360px заголовку «Подарки» не хватает места — остаётся бант,
        а «Отправить» читает скринридер (и подсказка title). */}
    <span className="max-[379px]:sr-only">Отправить</span>
  </Link>
);

// Экран «Подарки» (DESIGN.md §8.2): шапка с фильтрами, лента вишлиста,
// активные фильтры чипами, колода бирок.
export const GiftsPage = () => {
  const filters = useGiftFiltersStore((state) => state.filters);
  const setFilters = useGiftFiltersStore((state) => state.setFilters);
  const summary = useWishlistSummary();
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Ссылка-фильтр уходит с тем черновиком, что сейчас в шторке фильтров.
  const [pickFilters, setPickFilters] = useState<ProductFilters>(filters);
  const [pickOpen, setPickOpen] = useState(false);
  // Друг увидит «Азамат хочет подарить тебе подарок» (DESIGN.md §8.6): нет
  // имени — NameSheet первым шагом шторки; NAME_REQUIRED — поверх и повтор.
  const requireName = useRequireName(NAME_CAPTIONS.pick);
  // Санта ждёт вишлист (R06, Y03): строка над колодой, после первого свайпа —
  // иконка в шапке.
  const santa = useSantaNudgeBanner({
    budgetMax: filters.budget.max,
    onBudget: (max) =>
      setFilters({ ...filters, budget: { ...filters.budget, max } }),
  });
  // Куда летят «Хочу» — при двух и больше вишлистах (spec-multi-wishlists
  // §4.3). Лишнего ряда над колодой не добавляет (UX-аудит WL07): до порога —
  // в ряду ленты прогресса, после — на её месте, а если есть фильтры —
  // первым чипом их ряда.
  const target = useWishTargetBanner();
  usePreloadWhenIdle(preloadSheets);
  usePreloadWhenIdle(summary.shareUnlocked ? preloadShareSheet : noop);
  const pillInFilters =
    summary.shareUnlocked && countActiveFilters(filters) > 0;

  return (
    <Screen>
      <AppHeader
        title="Подарки"
        actions={
          <>
            {santa.headerAction}
            {summary.shareUnlocked && <SendWishlistChip />}
            <FiltersButton
              filters={filters}
              onClick={() => setFiltersOpen(true)}
            />
          </>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col pb-[var(--tabbar-space)]">
        {santa.banner}
        <ActiveFilterChips
          filters={filters}
          leading={pillInFilters ? target.pill : undefined}
          onChange={setFilters}
        />
        <GiftDeck
          filters={filters}
          onEditFilters={() => setFiltersOpen(true)}
          onSwipe={santa.collapse}
          ribbonPill={pillInFilters ? undefined : target.compactPill}
        />
      </div>
      <FiltersSheet
        open={filtersOpen}
        filters={filters}
        onClose={() => setFiltersOpen(false)}
        onApply={(next) => {
          setFilters(next);
          setFiltersOpen(false);
        }}
        onSendToFriend={(draft) => {
          setFiltersOpen(false);
          setPickFilters(draft);
          setPickOpen(true);
        }}
      />
      <PickRequestSheet
        open={pickOpen}
        filters={pickFilters}
        conditions={describeFilters(pickFilters)}
        onClose={() => setPickOpen(false)}
        nameStep={
          requireName.needsName ? (
            <NameForm caption={NAME_CAPTIONS.pick} />
          ) : undefined
        }
        onShareError={requireName.handleError}
      />
      {requireName.sheet}
      {target.sheets}
      {/* «Собрать вишлист» из своей строки игры Санты (?santa=, OT01). */}
      {santa.linkAction}
    </Screen>
  );
};

// Лента, пока вкладка запускается или создаётся профиль (DESIGN.md §6
// «Прелоадер»): шапка «Подарки», лента из 5 сегментов, скелетон карточки —
// та же разметка, что у экрана, без данных. Таб-бар рисует каркас (app).
export const GiftsPageSkeleton = () => (
  <Screen>
    <AppHeader
      title="Подарки"
      actions={
        <FiltersButton filters={EMPTY_FILTERS} onClick={() => undefined} />
      }
    />
    <div className="flex min-h-0 flex-1 flex-col pb-[var(--tabbar-space)]">
      <GiftDeckSkeleton />
    </div>
  </Screen>
);
