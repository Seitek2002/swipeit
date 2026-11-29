// Когда SessionGate создаёт профиль сам (DESIGN.md §8.1): только у
// запущенной вкладки (T29: запуск теперь начинается при загрузке модуля, но
// «готово» — по-прежнему после чтения сессии), только на экране, которому
// нужен профиль, и только если сессии правда нет. До запуска userId пуст у
// любого: без проверки ready вошедшему человеку создали бы второй профиль.
export type ProfileGateInput = {
  // Сервер ответил 401 (remote): спрашиваем, а не создаём новый молча.
  expired: boolean;
  mounted: boolean;
  needsProfile: boolean;
  ready: boolean;
  userId: null | string;
};

export const shouldCreateProfile = ({
  expired,
  mounted,
  needsProfile,
  ready,
  userId,
}: ProfileGateInput): boolean =>
  ready && mounted && needsProfile && !userId && !expired;

// Экран ждёт профиль: скелетон вместо экрана.
export const isWaitingForProfile = ({
  mounted,
  needsProfile,
  ready,
  userId,
}: ProfileGateInput): boolean =>
  needsProfile && (!ready || !mounted || !userId);
