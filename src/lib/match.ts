/** 曲目匹配的公共逻辑：iTunes 试听与 Navidrome 本地库共用同一套打分规则 */
export interface MatchCandidate {
  title: string;
  artist: string;
}

/** 归一化：小写、去掉 (Live) 之类的括号尾巴、非字母数字转空格 */
export function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[（(].*?[)）]/g, '')
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/gi, ' ')
    .trim();
}

/** 带版本后缀的曲名（Live/Remastered/Acoustic 等），同分时让位给原版 */
export function isVersioned(title: string): boolean {
  return /[（(\[]|\s-\s|remaster|acoustic|live|version|edit|mix/i.test(title);
}

/** 打分：曲名权重高于艺术家，避免翻唱抢走原曲；原版额外 +1 */
export function scoreCandidate(candidate: MatchCandidate, want: MatchCandidate): number {
  const t = normName(candidate.title);
  const a = normName(candidate.artist);
  const wantT = normName(want.title);
  const wantA = normName(want.artist);
  let score = 0;
  if (t === wantT) score += 4;
  else if (t.includes(wantT) || wantT.includes(t)) score += 2;
  if (a === wantA) score += 3;
  else if (a.includes(wantA) || wantA.includes(a)) score += 2;
  if (score > 0 && !isVersioned(candidate.title)) score += 1;
  return score;
}

/** 从候选集合里取最高分；同分保留先出现的（上游一般已按相关性排序） */
export function pickBest<T>(
  items: T[],
  want: MatchCandidate,
  map: (item: T) => MatchCandidate | null,
): T | null {
  let best: { score: number; item: T } | null = null;
  for (const item of items) {
    const candidate = map(item);
    if (!candidate?.title || !candidate?.artist) continue;
    const score = scoreCandidate(candidate, want);
    if (score === 0) continue;
    if (!best || score > best.score) best = { score, item };
  }
  return best?.item ?? null;
}
