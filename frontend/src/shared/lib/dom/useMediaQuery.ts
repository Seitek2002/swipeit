import { useSyncExternalStore } from "react";

// Совпадает ли медиазапрос — с подпиской на изменения (поворот, ширина окна).
// До гидратации и на сервере — false: HTML одинаковый для всех ширин.
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", listener);
      return () => list.removeEventListener("change", listener);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
