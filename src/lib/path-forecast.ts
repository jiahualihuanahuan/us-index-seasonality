export type PathSession = {
  iso: string;
  year: number;
  month: number;
  day: number;
  close: number;
};

export type PathPoint = {
  iso: string;
  offset: number;
  n: number;
  actual: number | null;
  mean: number | null;
  /** Bayes posterior path. `mean` stays the equal-weight prior. Bands use the posterior when it exists. */
  post: number | null;
  hi1: number | null;
  lo1: number | null;
  hi2: number | null;
  lo2: number | null;
  hi3: number | null;
  lo3: number | null;
};

export type BayesKey = "day" | "week" | "month" | "quarter" | "year";

export type BayesEvidence = {
  key: BayesKey;
  label: string;
  sessions: number;
  current: number;
  avg: number;
  stdev: number;
  z: number | null;
};

export type BayesUpdate = {
  evidences: BayesEvidence[];
  /** Kish effective sample size, 1 / Σw². */
  effective: number;
};

export type PathForecast = {
  anchorIso: string;
  samples: number;
  back: number;
  forward: number;
  bayes: BayesUpdate | null;
  points: PathPoint[];
};

export const PATH_BACK = 252;
export const PATH_FORWARD = 252;
const MIN_YEARS = 8;

const SPANS: Array<{ key: BayesKey; label: string }> = [
  { key: "day", label: "今日" },
  { key: "week", label: "本周" },
  { key: "month", label: "本月" },
  { key: "quarter", label: "本季" },
  { key: "year", label: "本年" },
];

export type Band = { offset: number; n: number; mean: number; sd: number };

/** Cross-year log-return from each anchor close to anchor+offset. Sample SD (n−1).
 *  Outcomes at or after `outcomeBefore` are dropped so the current print is not in the sample.
 */
export function cumulativeBands(
  closes: number[],
  anchors: number[],
  offsets: number[],
  outcomeBefore?: number,
): Band[] {
  return offsets.map((offset) => {
    const logs: number[] = [];
    for (const index of anchors) {
      const j = index + offset;
      if (j < 0 || j >= closes.length) continue;
      if (outcomeBefore != null && j >= outcomeBefore) continue;
      const base = closes[index];
      const px = closes[j];
      if (!(base > 0) || !(px > 0)) continue;
      logs.push(Math.log(px / base));
    }
    const n = logs.length;
    if (n === 0) return { offset, n: 0, mean: 0, sd: 0 };
    const mean = logs.reduce((sum, value) => sum + value, 0) / n;
    if (n < 2) return { offset, n, mean, sd: 0 };
    const variance = logs.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1);
    return { offset, n, mean, sd: Math.sqrt(Math.max(0, variance)) };
  });
}

function dayOfYear(year: number, month: number, day: number) {
  const dim = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const clamped = Math.min(day, dim);
  const utc = Date.UTC(year, month - 1, clamped);
  const start = Date.UTC(year, 0, 1);
  return Math.round((utc - start) / 86400000) + 1;
}

function plusBusinessDays(iso: string, sessions: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  let left = sessions;
  while (left > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    const weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function level(log: number | null) {
  if (log == null || !Number.isFinite(log)) return null;
  return 100 * Math.exp(log);
}

function isoWeek(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  const utcDay = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - utcDay);
  const isoYear = date.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

function sameSpan(a: PathSession, b: PathSession, key: BayesKey) {
  if (key === "day") return a.iso === b.iso;
  if (key === "week") return isoWeek(a.year, a.month, a.day) === isoWeek(b.year, b.month, b.day);
  if (key === "month") return a.year === b.year && a.month === b.month;
  if (key === "quarter") return a.year === b.year && Math.floor((a.month - 1) / 3) === Math.floor((b.month - 1) / 3);
  return a.year === b.year;
}

/** Index of the close just before this span. Null when the span starts at the first bar. */
function spanPrev(sessions: PathSession[], index: number, key: BayesKey) {
  if (index <= 0) return null;
  if (key === "day") return index - 1;
  const here = sessions[index];
  let first = index;
  for (let i = index; i >= 0; i -= 1) {
    if (!sameSpan(sessions[i], here, key)) break;
    first = i;
  }
  return first === 0 ? null : first - 1;
}

function spanReturn(closes: number[], index: number, prev: number | null) {
  if (prev == null || prev < 0 || prev >= index) return null;
  const base = closes[prev];
  const px = closes[index];
  if (!(base > 0) || !(px > 0)) return null;
  return px / base - 1;
}

function invertMatrix(matrix: number[][]) {
  const n = matrix.length;
  const a = matrix.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-10) return null;
    if (pivot !== col) {
      const swap = a[col];
      a[col] = a[pivot];
      a[pivot] = swap;
    }
    const div = a[col][col];
    for (let j = 0; j < 2 * n; j += 1) a[col][j] /= div;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let j = 0; j < 2 * n; j += 1) a[row][j] -= factor * a[col][j];
    }
  }
  return a.map((row) => row.slice(n));
}

function mahalanobis(diff: number[], inverse: number[][]) {
  let sum = 0;
  for (let i = 0; i < diff.length; i += 1) {
    let row = 0;
    for (let j = 0; j < diff.length; j += 1) row += inverse[i][j] * diff[j];
    sum += diff[i] * row;
  }
  return Math.max(0, sum);
}

/**
 * Posterior weights over historical rows. Prior is uniform.
 * Likelihood is normal on standardized day/week/month/quarter/year returns,
 * using their correlation so nested spans are not counted five times.
 */
export function bayesWeightVector(history: number[][], current: number[]) {
  const rows = history.filter((row) => row.length === current.length && row.every((value) => Number.isFinite(value)));
  if (rows.length < MIN_YEARS || current.length < 2 || current.some((value) => !Number.isFinite(value))) return null;
  const k = current.length;
  const mean = Array.from({ length: k }, (_, feature) => rows.reduce((sum, row) => sum + row[feature], 0) / rows.length);
  const sd = mean.map((avg, feature) => {
    const variance = rows.reduce((sum, row) => sum + (row[feature] - avg) ** 2, 0) / (rows.length - 1);
    return Math.sqrt(Math.max(0, variance));
  });
  const zRows = rows.map((row) => row.map((value, feature) => (sd[feature] > 1e-8 ? (value - mean[feature]) / sd[feature] : 0)));
  const zCurrent = current.map((value, feature) => (sd[feature] > 1e-8 ? (value - mean[feature]) / sd[feature] : 0));
  const cov = Array.from({ length: k }, () => Array.from({ length: k }, () => 0));
  for (const row of zRows) {
    for (let a = 0; a < k; a += 1) {
      for (let b = 0; b < k; b += 1) cov[a][b] += row[a] * row[b];
    }
  }
  for (let a = 0; a < k; a += 1) {
    for (let b = 0; b < k; b += 1) cov[a][b] /= rows.length - 1;
    cov[a][a] += 0.35;
  }
  const inverse = invertMatrix(cov);
  if (!inverse) return null;
  const distances = zRows.map((row) => mahalanobis(row.map((value, feature) => value - zCurrent[feature]), inverse));
  const logs = distances.map((distance) => -0.5 * distance);
  const peak = Math.max(...logs);
  const raw = logs.map((value) => Math.exp(value - peak));
  const sum = raw.reduce((total, value) => total + value, 0);
  if (!(sum > 0)) return null;
  const weights = raw.map((value) => value / sum);
  const effective = 1 / weights.reduce((total, value) => total + value * value, 0);
  return { weights, zCurrent, mean, sd, effective };
}

function weightedLog(logs: number[], weights: number[]) {
  let wsum = 0;
  let w2 = 0;
  for (let i = 0; i < logs.length; i += 1) {
    wsum += weights[i];
    w2 += weights[i] * weights[i];
  }
  if (!(wsum > 0)) return null;
  let mean = 0;
  for (let i = 0; i < logs.length; i += 1) mean += (weights[i] / wsum) * logs[i];
  const neff = (wsum * wsum) / w2;
  if (neff < 2) return { mean, sd: 0, n: logs.length };
  let scatter = 0;
  for (let i = 0; i < logs.length; i += 1) scatter += weights[i] * (logs[i] - mean) ** 2;
  const denom = wsum * (1 - w2 / (wsum * wsum));
  const sd = denom > 1e-8 ? Math.sqrt(Math.max(0, scatter / denom)) : 0;
  return { mean, sd, n: logs.length };
}

export function buildPathForecast(input: PathSession[], fromYear: number): PathForecast | null {
  const sessions = input
    .filter((session) => Number.isFinite(session.close) && session.close > 0 && session.iso)
    .slice()
    .sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0));
  const deduped: PathSession[] = [];
  for (const session of sessions) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.iso === session.iso) deduped[deduped.length - 1] = session;
    else deduped.push(session);
  }
  if (deduped.length < MIN_YEARS + 2) return null;

  const last = deduped[deduped.length - 1];
  const todayIndex = deduped.length - 1;
  const anchors: number[] = [];
  let cursor = 0;
  while (cursor < deduped.length) {
    const year = deduped[cursor].year;
    let end = cursor;
    while (end < deduped.length && deduped[end].year === year) end += 1;
    if (year >= fromYear && year < last.year) {
      const target = dayOfYear(year, last.month, last.day);
      let best = -1;
      let bestDist = 99;
      for (let index = cursor; index < end; index += 1) {
        const session = deduped[index];
        const dist = Math.abs(dayOfYear(session.year, session.month, session.day) - target);
        if (dist < bestDist) {
          bestDist = dist;
          best = index;
        }
      }
      if (best >= 0 && bestDist <= 5) anchors.push(best);
    }
    cursor = end;
  }
  if (anchors.length < MIN_YEARS) return null;

  const closes = deduped.map((session) => session.close);
  const usable = anchors.filter((index) => index < todayIndex);
  const offsets: number[] = [];
  for (let offset = -PATH_BACK; offset <= PATH_FORWARD; offset += 1) offsets.push(offset);
  const bands = cumulativeBands(closes, usable, offsets, todayIndex);
  const byOffset = new Map(bands.map((band) => [band.offset, band]));

  const featureAt = (index: number) => {
    const values: Array<number | null> = [];
    const sessionsInSpan: number[] = [];
    for (const span of SPANS) {
      const prev = spanPrev(deduped, index, span.key);
      values.push(spanReturn(closes, index, prev));
      sessionsInSpan.push(prev == null ? 0 : index - prev);
    }
    return { values, sessionsInSpan };
  };
  const historyRows: number[][] = [];
  const historyIndex: number[] = [];
  for (const index of usable) {
    const row = featureAt(index);
    if (row.values.every((value) => value != null)) {
      historyRows.push(row.values as number[]);
      historyIndex.push(index);
    }
  }
  const currentFeatures = featureAt(todayIndex);
  const bayesFit =
    currentFeatures.values.every((value) => value != null)
      ? bayesWeightVector(historyRows, currentFeatures.values as number[])
      : null;
  const bayes: BayesUpdate | null = bayesFit
    ? {
        effective: bayesFit.effective,
        evidences: SPANS.map((span, feature) => ({
          key: span.key,
          label: span.label,
          sessions: currentFeatures.sessionsInSpan[feature],
          current: currentFeatures.values[feature] ?? 0,
          avg: bayesFit.mean[feature],
          stdev: bayesFit.sd[feature],
          z: bayesFit.sd[feature] > 1e-8 ? bayesFit.zCurrent[feature] : null,
        })),
      }
    : null;

  const points: PathPoint[] = [];
  for (const offset of offsets) {
    if (offset <= 0 && todayIndex + offset < 0) continue;
    const band = byOffset.get(offset);
    const enough = band != null && band.n >= MIN_YEARS;
    const meanLog = enough ? band.mean : null;
    const priorSd = enough ? band.sd : null;
    const postLogs: number[] = [];
    const postWeights: number[] = [];
    if (bayesFit) {
      for (let row = 0; row < historyIndex.length; row += 1) {
        const index = historyIndex[row];
        const j = index + offset;
        if (j < 0 || j >= closes.length) continue;
        if (offset !== 0 && j >= todayIndex) continue;
        const base = closes[index];
        const px = closes[j];
        if (!(base > 0) || !(px > 0)) continue;
        postLogs.push(Math.log(px / base));
        postWeights.push(bayesFit.weights[row]);
      }
    }
    const weighted = postLogs.length >= MIN_YEARS ? weightedLog(postLogs, postWeights) : null;
    const postLog = weighted ? weighted.mean : null;
    const postSd = weighted ? weighted.sd : null;
    const usePost = postLog != null && postSd != null && weighted != null && weighted.n >= MIN_YEARS;
    const bandLog = usePost ? postLog : meanLog;
    const bandSd = usePost ? postSd : priorSd;
    const shift = (k: number) => (bandLog == null || bandSd == null ? null : level(bandLog + k * bandSd));
    const session = offset <= 0 ? deduped[todayIndex + offset] : null;
    points.push({
      iso: session ? session.iso : plusBusinessDays(last.iso, offset),
      offset,
      n: band?.n ?? 0,
      actual: session ? (session.close / last.close) * 100 : null,
      mean: meanLog == null ? null : level(meanLog),
      post: offset >= 0 && postLog != null ? level(postLog) : null,
      hi1: offset >= 0 ? shift(1) : null,
      lo1: offset >= 0 ? shift(-1) : null,
      hi2: offset >= 0 ? shift(2) : null,
      lo2: offset >= 0 ? shift(-2) : null,
      hi3: offset >= 0 ? shift(3) : null,
      lo3: offset >= 0 ? shift(-3) : null,
    });
  }

  return {
    anchorIso: last.iso,
    samples: usable.length,
    back: PATH_BACK,
    forward: PATH_FORWARD,
    bayes,
    points,
  };
}
