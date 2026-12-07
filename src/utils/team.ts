import type { Supporter } from '../api/types';

/** «Миша, Катя и вы» / «Миша, Катя, Оля и ещё 2 · и вы» / «только вы» */
export function teamText(team: Supporter[]): string {
  const others = team.filter((s) => !s.is_me).map((s) => s.first_name);
  const me = team.some((s) => s.is_me);
  if (others.length === 0) return me ? 'только вы' : '';
  const names = others.length <= 3 ? others.join(', ') : `${others.slice(0, 2).join(', ')} и ещё ${others.length - 2}`;
  return me ? `${names} и вы` : names;
}
