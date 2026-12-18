export const forgeOrigin = 'https://typeforge-classroom.web.app';

export const GAME_LINKS = [
  { id: 'forge', label: '타자공방', href: forgeOrigin + '/', icon: '⌨' },
  { id: 'flick', label: '방과후 미니게임', href: 'https://after-school-flick.web.app/', icon: '◎' },
  { id: 'arena', label: '스쿨아레나', href: 'https://last30-school-arena.onrender.com/', icon: '⚔' },
  { id: 'survivors', label: '방과후 대소동', href: 'https://after-school-survivors.yangsoon.chatgpt.site/', icon: '⚡' },
  { id: 'brain', label: '두뇌 서바이벌', href: 'https://after-school-brain.web.app/', icon: '🧠' },
];

export const GAME_ICON_OPTIONS = [
  { id: 'gamepad', label: '게임패드', icon: '🎮' },
  { id: 'brain', label: '두뇌', icon: '🧠' },
  { id: 'keyboard', label: '키보드', icon: '⌨' },
  { id: 'target', label: '과녁', icon: '🎯' },
  { id: 'swords', label: '검', icon: '⚔' },
  { id: 'lightning', label: '번개', icon: '⚡' },
  { id: 'trophy', label: '트로피', icon: '🏆' },
  { id: 'puzzle', label: '퍼즐', icon: '🧩' },
  { id: 'rocket', label: '로켓', icon: '🚀' },
  { id: 'numbers', label: '숫자', icon: '🔢' },
  { id: 'dice', label: '주사위', icon: '🎲' },
  { id: 'music', label: '음표', icon: '🎵' },
];

export function validateGameLink({ label, href, iconKey }) {
  const name = typeof label === 'string' ? label.trim() : '';
  const address = typeof href === 'string' ? href.trim() : '';
  if (!name || name.length > 50) throw new Error('게임 이름을 1~50자로 입력해 주세요.');
  if (!address || address.length > 2048) throw new Error('게임 주소를 확인해 주세요.');
  let url;
  try { url = new URL(address); } catch { /* The same validation message covers malformed URLs. */ }
  if (url?.protocol !== 'https:' || url.username || url.password) {
    throw new Error('https://로 시작하는 게임 주소를 입력해 주세요.');
  }
  if (url.href.length > 2048) throw new Error('게임 주소를 확인해 주세요.');
  if (!GAME_ICON_OPTIONS.some(option => option.id === iconKey)) throw new Error('기본 아이콘을 선택해 주세요.');
  return { label: name, href: url.href, iconKey };
}

export function getGameLinks(customLinks = {}) {
  const customGames = [];
  for (const [id, entry] of Object.entries(customLinks ?? {})) {
    if (!/^game-[\da-f-]{36}$/i.test(id)) continue;
    try {
      const { label, href, iconKey } = validateGameLink(entry);
      const { icon } = GAME_ICON_OPTIONS.find(option => option.id === iconKey);
      const createdAt = entry.createdAt?.toMillis?.() ?? Number(entry.createdAt || 0);
      customGames.push({ id, label, href, icon, createdAt });
    } catch {
      // A legacy or invalid shortcut cannot become a clickable external link.
    }
  }
  customGames.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return [...GAME_LINKS, ...customGames];
}
