import Link from "next/link";

import { ChevronLeft } from "lucide-react";

import { ROUTES } from "@/shared/config";
import {
  Brand,
  ContentSkeleton,
  IconButton,
  Screen,
  ScreenBody,
} from "@/shared/ui";

// Шапка и скелетон — отдельным модулем (T31): скелетон нужен
// app/route-skeleton.tsx на каждом экране до запуска вкладки, и если бы он
// жил рядом с экраном, в стартовый бандл ленты попадала бы вся колода друга.

export const TopBar = ({ onBack }: { onBack?: () => void }) => (
  <div className="flex h-[52px] flex-none items-center gap-1 px-5">
    {onBack && (
      <IconButton label="Назад" className="-ml-3" onClick={onBack}>
        <ChevronLeft aria-hidden size={26} strokeWidth={1.75} />
      </IconButton>
    )}
    <Link
      href={ROUTES.HOME}
      aria-label="SwipeIt"
      className="inline-flex min-h-11 items-center"
    >
      <Brand size="sm" />
    </Link>
  </div>
);

// Пока ссылка читается или профиль загружается: шапка и скелетон, а не
// логотип по центру (DESIGN.md §6 «Прелоадер»).
export const PickSkeletonBody = () => (
  <>
    <TopBar />
    <ScreenBody>
      <ContentSkeleton />
    </ScreenBody>
  </>
);

// Тот же экран до запуска вкладки (app/route-skeleton.tsx).
export const PickInvitePageSkeleton = () => (
  <Screen>
    <PickSkeletonBody />
  </Screen>
);
