"use client";

import { useQuery } from "@tanstack/react-query";
import { Tag } from "lucide-react";

import { catalogKeys, getProduct } from "@/shared/api";
import { withBasePath } from "@/shared/lib/base-path";
import { useCustomImageUrl } from "@/shared/lib/dom";

import type { WishlistCover } from "../model";

// Обложка строки вишлиста 40 px (spec-multi-wishlists §4.2, §4.3, §4.8):
// первое фото вишлиста, иначе пустая бирка в линию. Одна на шторки
// «Переместить в…», «Куда попадают „Хочу“», ⋮ карточки и выбор Санты.
// Товар — тот же кэш, что у useProduct и мини-бирок (entities/product сюда
// не импортируем: сущность не тянет другую); фото без выбранного варианта —
// первое, как imageForChoice без выбора.
export const ListCover = ({ cover }: { cover?: WishlistCover }) => {
  const productId = cover?.productId;
  const { data: product } = useQuery({
    queryKey: catalogKeys.product(productId ?? ""),
    queryFn: () => getProduct(productId ?? ""),
    enabled: Boolean(productId),
    staleTime: Infinity,
  });
  const customImage = useCustomImageUrl(cover?.imageKey);
  const image = product?.images[0];
  const src = productId
    ? image
      ? withBasePath(image.src)
      : null
    : customImage;
  return (
    <span className="bg-paper-2 grid size-10 flex-none place-items-center overflow-hidden rounded-[10px]">
      {src ? (
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        <Tag
          aria-hidden
          size={18}
          strokeWidth={1.75}
          className="text-ink-soft"
        />
      )}
    </span>
  );
};
