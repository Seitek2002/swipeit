"use client";

import type { ReactNode } from "react";

import type { WishlistSummary } from "@/shared/api";
import { cn } from "@/shared/lib/utils";

import { useWishesInBudget } from "../api";
import { santaListCaption } from "../wishlist-choice";

type Props = {
  // Бюджет игры для подписи «3 в бюджете 2 000 сом»; null — не задан.
  budget: null | number;
  disabled?: boolean;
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
  label,
  lists,
  onChange,
  renderCover,
  value,
}: Props) => {
  const inBudget = useWishesInBudget(lists, budget, true);
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col">
      {lists.map((list) => {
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
    <p className="text-caption text-rose mt-2">
      Поменять можно потом, на экране игры
    </p>
  </section>
);
