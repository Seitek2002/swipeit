"use client";

import { type ReactNode, useState } from "react";

import { ChevronDown } from "lucide-react";

import type { WishlistSummary } from "@/shared/api";
import { cn } from "@/shared/lib/utils";

import { useWishesInBudget } from "../api";
import {
  moreEmptyListsLabel,
  santaChoiceRows,
  santaListCaption,
  withFirst,
} from "../wishlist-choice";

type Props = {
  // Бюджет игры для подписи «3 в бюджете 2 000 сом»; null — не задан.
  budget: null | number;
  disabled?: boolean;
  // Какой вишлист поставить первой строкой (T30, 3.15) — выбранный по
  // умолчанию; не задан — порядок ряда.
  firstId?: string;
  label: string;
  lists: readonly WishlistSummary[];
  onChange: (id: string) => void;
  // Обложка строки 40 px — ListCover из entities/wishlist: сущность Санты
  // другую сущность не импортирует, обложку ей передаёт страница.
  renderCover: (list: WishlistSummary) => ReactNode;
  value: string | undefined;
};

// Какой вишлист увидит Санта (spec-multi-wishlists §4.8): строки-радио
// 56 px — обложка, название, «5 желаний, 3 в бюджете 2 000 сом». Общие у
// приглашения, новой игры и шторки «Поменять» на экране игры.
export const SantaWishlistChoice = ({
  budget,
  disabled = false,
  firstId,
  label,
  lists: rowLists,
  onChange,
  renderCover,
  value,
}: Props) => {
  const lists = withFirst(rowLists, firstId);
  const inBudget = useWishesInBudget(lists, budget, true);
  // Пустые свёрнуты (WL10): при 9 вишлистах блок не уводит «Кто играет»
  // на второй экран.
  const [expanded, setExpanded] = useState(false);
  const rows = santaChoiceRows(lists, value);
  const shown = expanded ? lists : rows.shown;
  const collapsed = !expanded && rows.hidden.length > 0;
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col">
      {shown.map((list) => {
        const selected = list.id === value;
        return (
          <button
            key={list.id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => {
              if (!selected) onChange(list.id);
            }}
            className="border-line flex h-14 w-full items-center gap-3 border-b text-left last:border-b-0 disabled:opacity-60"
          >
            {renderCover(list)}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-paper truncate text-[16px] leading-[22px] font-medium">
                {list.name}
              </span>
              <span className="text-caption text-rose truncate">
                {santaListCaption({
                  activeCount: list.activeCount,
                  budget,
                  inBudget: inBudget.get(list.id),
                })}
              </span>
            </span>
            <span
              aria-hidden
              className={cn(
                "ease-out-soft grid size-[22px] flex-none place-items-center rounded-full border-[1.5px] transition-colors duration-200",
                selected ? "border-paper" : "border-rose/60",
              )}
            >
              {selected && <span className="bg-paper size-3 rounded-full" />}
            </span>
          </button>
        );
      })}
      {collapsed && (
        // Высота 36 px, зона нажатия 44 px — псевдоэлементом.
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setExpanded(true)}
          className="text-caption text-rose relative flex h-9 items-center gap-1 self-start font-semibold before:absolute before:-inset-x-2 before:-inset-y-1 before:content-['']"
        >
          {moreEmptyListsLabel(rows.hidden.length)}
          <ChevronDown aria-hidden size={16} strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
};

// Блок над «Вступить в игру» и в форме новой игры (§4.8): подпись, строки и
// «Поменять можно потом, на экране игры».
export const SantaWishlistField = (props: Omit<Props, "label">) => (
  <section>
    {/* Для скринридера то же название — у группы (aria-label). */}
    <p aria-hidden className="text-label mb-1">
      Какой вишлист увидит твой Санта
    </p>
    <SantaWishlistChoice {...props} label="Какой вишлист увидит твой Санта" />
    <p className="text-caption text-rose mt-1">
      Поменять можно потом, на экране игры
    </p>
  </section>
);
