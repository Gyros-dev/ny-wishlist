import { openTelegramLink } from '../telegram/webapp';

const BOT_USERNAME = (import.meta.env.VITE_BOT_USERNAME ?? '').replace(/^@/, '');
const APP_SHORT_NAME = import.meta.env.VITE_APP_SHORT_NAME ?? '';

export const canShare = BOT_USERNAME !== '';

/** Ссылка на мини-приложение; startapp=r<код> — приглашение в компанию. */
export function appLink(startParam?: string): string | null {
  if (!BOT_USERNAME) return null;
  const base = APP_SHORT_NAME
    ? `https://t.me/${BOT_USERNAME}/${APP_SHORT_NAME}`
    : `https://t.me/${BOT_USERNAME}`;
  return startParam ? `${base}?startapp=${encodeURIComponent(startParam)}` : base;
}

/** Добавить бота в группу админом — запасной путь для «Создать чат сбора» */
export function startGroupLink(startParam: string): string | null {
  if (!BOT_USERNAME) return null;
  return `https://t.me/${BOT_USERNAME}?startgroup=${encodeURIComponent(startParam)}&admin=invite_users`;
}

export function inviteLink(inviteCode: string): string | null {
  return appLink(`r${inviteCode}`);
}

export function shareToTelegram(link: string, text: string) {
  openTelegramLink(
    `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`,
  );
}

/** startapp-параметр «открыть сбор на друга»: f<id компании без дефисов>_<id друга> */
export const poolLinkParam = (roomId: string, friendId: number) => `f${roomId.replaceAll('-', '')}_${friendId}`;

/**
 * Ссылки из сообщений бота: f… — вишлист друга, h… — главный экран компании.
 * null — это не такая ссылка (например, приглашение).
 */
export function parseDeepLink(param: string | undefined): { roomId: string; friendId: number | null } | null {
  const m = /^([fh])([0-9a-f]{32})(?:_(\d+))?$/.exec(param ?? '');
  if (!m) return null;
  const h = m[2];
  const roomId = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  return { roomId, friendId: m[1] === 'f' && m[3] ? Number(m[3]) : null };
}

/** «rnyfriends2027» → «nyfriends2027» */
export function inviteCodeFromStartParam(param: string | undefined): string | null {
  const m = /^r([A-Za-z0-9_-]{6,32})$/.exec(param ?? '');
  return m ? m[1] : null;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
