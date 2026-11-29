"use client";

import { useState } from "react";

import { ChevronDown, ExternalLink, Gift, Star } from "lucide-react";

import { ProductDetailsSheet } from "@/features/product-details";

import {
  type Product,
  cheapestOffer,
  describeVariant,
  imageForChoice,
  storeLabel,
  useProduct,
  useRemovedProductIds,
} from "@/entities/product";
import type { SantaWardItem } from "@/entities/santa-game";

import type { Audience } from "@/shared/config";
import { withBasePath } from "@/shared/lib/base-path";
import { formatPrice } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { Skeleton } from "@/shared/ui";

import {
  boughtOutsideLine,
  emptyWardIdeasLine,
  listUpdatedCaption,
  splitWardItems,
  wardIdeasRule,
  wardProductIds,
} from "../model/ward";
import { useSantaIdeas } from "./use-santa-ideas";

type OpenDetails = (product: Product, choice?: Record<string, string>) => void;

// Куда идти покупать (auto-tasks U10): товар — в самый дешёвый магазин, своё
// желание — по ссылке подопечного.
const buyLinkOf = (item: SantaWardItem, product?: Product) => {
  if (product) {
    const offer = cheapestOffer(product);
    return { href: offer.url, label: `Купить на ${storeLabel(offer)}` };
  }
  return item.custom?.url
    ? { href: item.custom.url, label: "Где купить" }
    : null;
};

const WardRow = ({
  item,
  onOpen,
}: {
  item: SantaWardItem;
  onOpen: OpenDetails;
}) => {
  const { data: product } = useProduct(item.productId);
  const image = product
    ? imageForChoice(product, item.variantChoice)
    : undefined;
  const title = product?.title ?? item.custom?.title ?? "…";
  const variant = product ? describeVariant(product, item.variantChoice) : "";
  const price =
    item.priceMin === null ? "" : formatPrice(item.priceMin, item.priceMax);
  // Друзья уже выбрали (X02) — без «Купить», приглушённо.
  const buy = item.reserved ? null : buyLinkOf(item, product);
  return (
    <li
      className={cn(
        "paper rounded-paper shadow-paper flex items-start gap-3 p-2.5",
        item.reserved && "opacity-60",
      )}
    >
      {/* Фото открывает подробности (только посмотреть — выбор подопечного),
          как у гостя (auto-tasks U10). */}
      <button
        type="button"
        disabled={!product}
        onClick={() => product && onOpen(product, item.variantChoice)}
        aria-label={product ? `Подробнее: ${title}` : title}
        className="bg-paper-2 relative grid size-16 flex-none place-items-center overflow-hidden rounded-[14px]"
      >
        {image ? (
          <img
            src={withBasePath(image.src)}
            alt=""
            className="size-full object-cover"
          />
        ) : (
          <Gift
            aria-hidden
            size={26}
            strokeWidth={1.5}
            className="text-ink-soft"
          />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <p className="text-title-3 line-clamp-2">
          {item.priority === "top" && (
            <Star
              role="img"
              aria-label="Очень хочу"
              size={14}
              strokeWidth={1.75}
              className="fill-champagne text-champagne mr-1 inline align-[-1px]"
            />
          )}
          {title}
        </p>
        {price && <p className="text-price mt-0.5 text-[15px]">{price}</p>}
        {(variant || item.note) && (
          <p className="text-caption text-ink-soft mt-0.5 line-clamp-2">
            {[variant && `Подойдёт: ${variant}`, item.note && `«${item.note}»`]
              .filter(Boolean)
              .join(". ")}
          </p>
        )}
        {item.reserved && (
          <p className="text-caption text-ink-soft mt-1">
            Уже выбрали — возьми другое
          </p>
        )}
        {item.reservedByMe && (
          <p className="text-caption text-ink mt-1 font-semibold">
            Это твоя покупка
          </p>
        )}
        {buy && (
          // Следующий шаг Санты — купить: «мандарин-чернила», как у гостя.
          <a
            href={buy.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-mandarin-ink -mb-1.5 flex min-h-11 items-center gap-1.5 text-[15px] leading-5 font-semibold"
          >
            {buy.label}
            <ExternalLink aria-hidden size={16} strokeWidth={2} />
          </a>
        )}
      </div>
    </li>
  );
};

// Вишлист подопечного (DESIGN.md §8.8): сначала то, что в бюджете игры;
// дороже бюджета — свёрнуто под «Дороже бюджета: 4».
// Идея — в виде строки вишлиста подопечного, но без звезды и заметки.
const ideaItem = (product: Product): SantaWardItem => ({
  key: product.id,
  productId: product.id,
  priority: "normal",
  overBudget: false,
  priceMin: product.priceMin,
  priceMax: product.priceMax,
});

const SantaIdeas = ({
  audience,
  budget,
  name,
  empty,
  exclude,
  onOpen,
}: {
  audience?: Audience;
  budget: number;
  empty: boolean;
  exclude: ReadonlySet<string>;
  name: string;
  onOpen: OpenDetails;
}) => {
  const { ideas, pending } = useSantaIdeas({ audience, budget, exclude });
  if (pending) {
    return <Skeleton tone="paper" className="h-20 rounded-[18px]" />;
  }
  if (ideas.length === 0) return null;
  return (
    <section aria-label="Идеи в бюджете" className="flex flex-col gap-3">
      <h2 className="text-label">Идеи до {formatPrice(budget)}</h2>
      <p className="text-caption text-rose -mt-1.5">
        {empty
          ? emptyWardIdeasLine(name, budget)
          : "В бюджете мало желаний — вот ещё идеи из каталога"}
      </p>
      <ul className="flex flex-col gap-3">
        {ideas.map((product) => (
          <WardRow key={product.id} item={ideaItem(product)} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
};

// Купленное не из нового вишлиста подопечного (OR07) и купленная идея из
// письма (T32) — одной строкой над списком: название товара — из каталога.
const BoughtOutside = ({
  productId,
  customTitle,
}: {
  customTitle?: string;
  productId?: string;
}) => {
  const { data: product } = useProduct(productId);
  const title = product?.title ?? customTitle ?? "…";
  return (
    <p className="paper rounded-paper shadow-paper text-caption text-ink flex items-center gap-2 px-3 py-2.5 font-semibold">
      <Gift aria-hidden size={16} strokeWidth={1.75} className="flex-none" />
      <span className="min-w-0">{boughtOutsideLine(title)}</span>
    </p>
  );
};

export const WardWishlist = ({
  items: wardItems,
  name,
  audience,
  budget,
  boughtIdeaId,
  listUpdatedAt,
}: {
  // Кому подарок (OS02) — для идей из каталога.
  audience?: Audience;
  // Купленная идея из письма (T32, SantaMe.ideaProductId).
  boughtIdeaId?: string;
  budget: number;
  items: SantaWardItem[];
  // Подопечный сменил вишлист после жеребьёвки (OR07).
  listUpdatedAt?: string;
  name: string;
}) => {
  const { boughtOutside } = splitWardItems(wardItems);
  const updated = listUpdatedCaption(listUpdatedAt);
  const [showOver, setShowOver] = useState(false);
  const [details, setDetails] = useState<{
    choice?: Record<string, string>;
    product: Product;
  } | null>(null);
  const open: OpenDetails = (product, choice) =>
    setDetails({ product, choice });
  // Товар убрали из каталога (S07) — Санте такое желание не показываем, как
  // подаренное: купить его негде.
  const removedIds = useRemovedProductIds(wardProductIds(wardItems));
  // Меньше трёх желаний в бюджете — идеи из каталога (P05); то же правило
  // у шторки «Что подаришь?» (T32).
  const rule = wardIdeasRule(wardItems, removedIds);
  const items = rule.list;
  const inBudget = items.filter((item) => !item.overBudget);
  const overBudget = items.filter((item) => item.overBudget);

  const ideasBlock = rule.show && (
    <SantaIdeas
      audience={audience}
      budget={budget}
      name={name}
      empty={items.length === 0}
      exclude={rule.exclude}
      onOpen={open}
    />
  );
  const boughtLines = (
    <>
      {boughtOutside.map((item) => (
        <BoughtOutside
          key={item.key}
          productId={item.productId}
          customTitle={item.custom?.title}
        />
      ))}
      {boughtIdeaId && <BoughtOutside productId={boughtIdeaId} />}
    </>
  );

  if (items.length === 0) {
    return (
      <div className="flex flex-col gap-5">
        {updated && <p className="text-caption text-rose">{updated}</p>}
        {boughtLines}
        {ideasBlock}
        <ProductDetailsSheet
          product={details?.product ?? null}
          choice={details?.choice}
          onClose={() => setDetails(null)}
        />
      </div>
    );
  }

  return (
    <section aria-label={`Вишлист: ${name}`} className="flex flex-col gap-3">
      <h2 className="text-label">Вишлист: {name}</h2>
      {updated && <p className="text-caption text-rose -mt-2">{updated}</p>}
      {boughtLines}
      {inBudget.length === 0 && (
        <p className="text-caption text-rose">
          В бюджете ничего нет — посмотри, что дороже, или выбери свой подарок.
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {inBudget.map((item) => (
          <WardRow key={item.key} item={item} onOpen={open} />
        ))}
      </ul>
      {overBudget.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={showOver}
            onClick={() => setShowOver(!showOver)}
            className="text-label text-rose flex min-h-11 items-center gap-1.5 self-start"
          >
            Дороже бюджета: {overBudget.length}
            <ChevronDown
              aria-hidden
              size={18}
              strokeWidth={1.75}
              className={cn("transition-transform", showOver && "rotate-180")}
            />
          </button>
          {showOver && (
            <ul className="flex flex-col gap-3 opacity-80">
              {overBudget.map((item) => (
                <WardRow key={item.key} item={item} onOpen={open} />
              ))}
            </ul>
          )}
        </>
      )}
      {ideasBlock}
      <ProductDetailsSheet
        product={details?.product ?? null}
        choice={details?.choice}
        onClose={() => setDetails(null)}
      />
    </section>
  );
};
