import { lazySheet } from "@/shared/ui";

// «Как тебя зовут?» отдельным чанком (T31): шторка нужна только перед первым
// действием, которое увидят другие. Экраны с таким действием подтягивают её
// заранее (NameSheet.preload) — она открывается с первого тапа.
export const NameSheet = lazySheet(() =>
  import("./NameSheet").then((module) => module.NameSheet),
);
