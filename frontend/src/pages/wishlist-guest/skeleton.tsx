import type { ReactNode } from "react";

import Link from "next/link";

import { ROUTES } from "@/shared/config";
import { Brand, Screen, ScreenBody, Skeleton } from "@/shared/ui";

// Каркас и скелетон — отдельным модулем (T31): скелетон нужен
// app/route-skeleton.tsx на каждом экране до запуска вкладки, и если бы он
// жил рядом с экраном, в стартовый бандл ленты попадал бы весь гостевой
// вишлист с бронью.

// Пока вишлист не пришёл: аватар владельца, заголовок, бумажный лист.
export const GuestSkeleton = () => (
  <div
    role="status"
    aria-label="Загружаем вишлист"
    className="flex flex-col gap-4 px-5 pt-6"
  >
    <Skeleton className="size-14 rounded-full" />
    <Skeleton className="h-9 w-3/4" />
    <Skeleton tone="paper" className="h-72 rounded-[22px]" />
  </div>
);

export const Frame = ({ children }: { children: ReactNode }) => (
  <Screen>
    <div className="flex h-[52px] flex-none items-center px-5">
      <Link
        href={ROUTES.HOME}
        aria-label="SwipeIt"
        className="inline-flex min-h-11 items-center"
      >
        <Brand size="sm" />
      </Link>
    </div>
    <ScreenBody>{children}</ScreenBody>
  </Screen>
);

// Тот же экран до запуска вкладки (app/route-skeleton.tsx): скелетон
// гостевого вишлиста вместо логотипа после прелоадера (DESIGN.md §6).
export const WishlistGuestPageSkeleton = () => (
  <Frame>
    <GuestSkeleton />
  </Frame>
);
