// «Что нового» показывается один раз после обновления. Новое обновление —
// новый RELEASE_ID и новые слайды в components/WhatsNew.tsx.
export const RELEASE_ID = '2026-12-stages';
const SEEN_KEY = 'wl:release-seen';

export function releaseSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === RELEASE_ID;
  } catch {
    return true;
  }
}

export function markReleaseSeen() {
  try {
    localStorage.setItem(SEEN_KEY, RELEASE_ID);
  } catch {
    // без хранилища покажем ещё раз — не страшно
  }
}
