"use client";

import { CheckCircle2 } from "lucide-react";

import {
  describeVariant,
  imageForChoice,
  useProducts,
} from "@/entities/product";
import { WishMiniTag } from "@/entities/wishlist";

import type { PickAnswer } from "@/shared/api";
import { withBasePath } from "@/shared/lib/base-path";
import { formatPrice } from "@/shared/lib/format";
import type { SharedPickRequest } from "@/shared/lib/share-codec";
import { Button, ScreenBody, Skeleton } from "@/shared/ui";

import { pickSentText } from "../model";

type Pick = PickAnswer["picks"][number];

type Props = {
  // Лимит выбран целиком: добавить нельзя, только выбрать заново.
  full: boolean;
  onMore: () => void;
  onResend: () => void;
  onRestart: () => void;
  picks: readonly Pick[];
  request: SharedPickRequest;
  restarting: boolean;
};

// Повторное открытие приглашения после отправки (T30, 3.5): что выбрано и
// что выбор уже ушёл. Главной кнопки нет — дело сделано: «Отправить ещё раз»
// вторичная, «Выбрать заново» (и «Выбрать ещё» без предела) — текстовые.
export const PickSent = ({
  request,
  picks,
  full,
  restarting,
  onResend,
  onRestart,
  onMore,
}: Props) => {
  const products = useProducts(picks.map((pick) => pick.productId));
  return (
    <>
      <ScreenBody className="px-5 pt-2.5">
        <CheckCircle2
          aria-hidden
          size={40}
          strokeWidth={1.75}
          className="text-mandarin"
        />
        <h1 className="text-title-1 mt-3">Выбор отправлен</h1>
        <p className="text-body text-rose mt-1.5">
          {pickSentText(request.from.name, full)}
        </p>
        <ul aria-label="Твой выбор" className="mt-5 flex flex-col gap-2.5 pb-6">
          {picks.map((pick) => {
            const product = products.get(pick.productId);
            if (!product) {
              return (
                <li key={pick.productId}>
                  <Skeleton tone="paper" className="h-[80px] rounded-[18px]" />
                </li>
              );
            }
            const image = imageForChoice(product, pick.variantChoice);
            return (
              <li key={pick.productId}>
                <WishMiniTag
                  title={product.title}
                  imageSrc={image ? withBasePath(image.src) : null}
                  imageAlt={image?.alt}
                  isTop={pick.priority === "top"}
                  variant={describeVariant(product, pick.variantChoice)}
                  meta={
                    request.hidePrices
                      ? undefined
                      : formatPrice(product.priceMin, product.priceMax)
                  }
                />
              </li>
            );
          })}
        </ul>
      </ScreenBody>
      <div className="flex flex-none flex-col items-stretch gap-1 px-5 pt-2 pb-[calc(env(safe-area-inset-bottom)+12px)]">
        <Button size="lg" variant="secondary" onClick={onResend}>
          Отправить ещё раз
        </Button>
        <div className="flex justify-center gap-2">
          <Button variant="ghost" loading={restarting} onClick={onRestart}>
            Выбрать заново
          </Button>
          {!full && (
            <Button variant="ghost" onClick={onMore}>
              Выбрать ещё
            </Button>
          )}
        </div>
      </div>
    </>
  );
};
