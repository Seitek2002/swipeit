import type { ReactNode } from "react";

import Link from "next/link";

import { ROUTES } from "@/shared/config";
import { Brand, ContentSkeleton, Screen, ScreenBody } from "@/shared/ui";

// Каркас и скелетон — отдельным модулем (T31): скелетон нужен
// app/route-skeleton.tsx на каждом экране до запуска вкладки, и если бы он
// жил рядом с экраном, в стартовый бандл ленты попадал бы весь экран.

// Приглашение в Тайного Санту по ссылке (TECH_SPEC §8): без таб-бара.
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

// Тот же экран до запуска вкладки (app/route-skeleton.tsx): шапка и скелетон
// вместо логотипа после прелоадера (DESIGN.md §6 «Прелоадер»).
export const SantaJoinPageSkeleton = () => (
  <Frame>
    <ContentSkeleton />
  </Frame>
);
