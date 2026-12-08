import assert from "node:assert/strict";
import test from "node:test";
import { bayesWeightVector, buildPathForecast, cumulativeBands, type PathSession } from "./path-forecast.ts";

test("cumulative bands are zero at the anchor and symmetric in log space", () => {
  const closes = [100, 110, 121, 133.1, 100, 90, 81, 72.9];
  const [at0, ahead, behind] = cumulativeBands(closes, [1, 5], [0, 1, -1]);
  assert.equal(at0.n, 2);
  assert.equal(at0.mean, 0);
  assert.equal(at0.sd, 0);
  const up = Math.log(121 / 110);
  const down = Math.log(81 / 90);
  assert.ok(Math.abs(ahead.mean - (up + down) / 2) < 1e-12);
  assert.ok(ahead.sd > 0);
  const backUp = Math.log(100 / 110);
  const backDown = Math.log(100 / 90);
  assert.ok(Math.abs(behind.mean - (backUp + backDown) / 2) < 1e-12);
});

function weekdays(year: number) {
  const days: Array<{ iso: string; month: number; day: number }> = [];
  for (let month = 1; month <= 12; month += 1) {
    const dim = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (let day = 1; day <= dim; day += 1) {
      const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      if (weekday === 0 || weekday === 6) continue;
      const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      days.push({ iso, month, day });
    }
  }
  return days;
}

test("seasonal path pins today at 100 and lifts the mean when later days are higher", () => {
  const sessions: PathSession[] = [];
  for (let year = 2001; year <= 2014; year += 1) {
    for (const day of weekdays(year)) {
      if (year === 2014 && day.month > 6) continue;
      const doy = Math.round((Date.parse(`${day.iso}T00:00:00Z`) - Date.parse(`${year}-01-01T00:00:00Z`)) / 86400000);
      sessions.push({
        iso: day.iso,
        year,
        month: day.month,
        day: day.day,
        close: 500 + doy,
      });
    }
  }
  const path = buildPathForecast(sessions, 2001);
  assert.ok(path);
  const today = path.points.find((point) => point.offset === 0);
  assert.ok(today);
  assert.equal(today.actual, 100);
  assert.ok(today.mean != null && Math.abs(today.mean - 100) < 1e-9);
  assert.ok(today.hi1 != null && Math.abs(today.hi1 - 100) < 1e-9);
  assert.ok(today.hi3 != null && Math.abs(today.hi3 - 100) < 1e-9);
  assert.equal(today.lo3, today.hi3);
  const ahead = path.points.find((point) => point.offset === 40);
  assert.ok(ahead);
  assert.equal(ahead.actual, null);
  assert.ok(ahead.mean != null && ahead.mean > 100);
  assert.ok(ahead.post != null);
  const center = ahead.post ?? ahead.mean;
  assert.ok(ahead.hi1 != null && ahead.hi2 != null && ahead.hi3 != null);
  assert.ok(ahead.lo1 != null && ahead.lo2 != null && ahead.lo3 != null);
  assert.ok(ahead.hi3 >= ahead.hi2 && ahead.hi2 >= ahead.hi1 && ahead.hi1 >= center);
  assert.ok(center >= ahead.lo1 && ahead.lo1 >= ahead.lo2 && ahead.lo2 >= ahead.lo3);
  const past = path.points.find((point) => point.offset === -20);
  assert.ok(past);
  assert.ok(past.actual != null && past.actual < 100);
  assert.equal(past.hi1, null);
  assert.ok(past.mean != null && past.mean < 100);
});

test("bayes puts more weight on years that match the new day, week, month, quarter and year", () => {
  const hot = [0.01, 0.03, 0.05, 0.08, 0.12];
  const cold = [-0.01, -0.03, -0.05, -0.08, -0.12];
  const history: number[][] = [];
  for (let i = 0; i < 8; i += 1) history.push(hot.map((value, feature) => value + (i - 3) * 0.0004 * (feature + 1)));
  for (let i = 0; i < 8; i += 1) history.push(cold.map((value, feature) => value + (i - 3) * 0.0004 * (feature + 1)));
  const fit = bayesWeightVector(history, hot);
  assert.ok(fit);
  const hotMass = fit.weights.slice(0, 8).reduce((sum, value) => sum + value, 0);
  assert.ok(hotMass > 0.75);
  assert.ok(fit.zCurrent[4] > 0);
  assert.ok(fit.effective < 16);
  assert.ok(fit.effective > 1);
});

test("a hot year so far lifts the posterior path above the equal-weight prior", () => {
  const sessions: PathSession[] = [];
  for (let year = 2001; year <= 2016; year += 1) {
    const hot = year % 2 === 0;
    for (const day of weekdays(year)) {
      if (year === 2016 && day.month > 6) continue;
      const doy = Math.round((Date.parse(`${day.iso}T00:00:00Z`) - Date.parse(`${year}-01-01T00:00:00Z`)) / 86400000);
      const june = 180;
      const before = hot ? 100 * Math.exp(0.001 * Math.min(doy, june)) : 100 * Math.exp(-0.0007 * Math.min(doy, june));
      const extra = Math.max(0, doy - june);
      const close = hot ? before * Math.exp(0.0014 * extra) : before * Math.exp(-0.001 * extra);
      sessions.push({ iso: day.iso, year, month: day.month, day: day.day, close });
    }
  }
  const path = buildPathForecast(sessions, 2001);
  assert.ok(path);
  assert.ok(path.bayes);
  assert.equal(path.bayes.evidences.length, 5);
  const yearZ = path.bayes.evidences.find((item) => item.key === "year");
  assert.ok(yearZ);
  assert.ok(yearZ.z != null && yearZ.z > 0.4);
  const ahead = path.points.find((point) => point.offset === 30);
  assert.ok(ahead);
  assert.ok(ahead.mean != null && ahead.post != null && ahead.post > ahead.mean);
});

