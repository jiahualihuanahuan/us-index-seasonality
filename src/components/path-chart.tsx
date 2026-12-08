import { useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { pct } from "@/lib/seasonality";
import type { PathForecast, PathPoint } from "@/lib/path-forecast";

const HORIZONS = [
  { sessions: 63, label: "一季" },
  { sessions: 126, label: "半年" },
  { sessions: 252, label: "一年" },
] as const;

function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

function tone(value: number) {
  if (value > 0.0000001) return "text-up";
  if (value < -0.0000001) return "text-down";
  return "text-muted";
}

function sigma(z: number | null) {
  if (z == null || !Number.isFinite(z)) return "无波动";
  const sign = z > 0 ? "+" : "";
  return `${sign}${z.toFixed(1)}σ`;
}

function retOf(level: number | null | undefined) {
  if (level == null || !Number.isFinite(level)) return "—";
  return pct(level / 100 - 1);
}

function Tip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: PathPoint }>;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  const ahead = row.offset > 0;
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-sm">
      <div className="text-muted">
        {row.iso}
        {row.offset === 0 ? " · 今天" : ahead ? ` · 往后 ${row.offset} 个交易日` : ` · 往前 ${-row.offset} 个交易日`}
      </div>
      {row.actual != null ? <div className="font-mono text-brass tabular-nums">实际 {retOf(row.actual)}</div> : null}
      <div className="font-mono text-fg tabular-nums">先验 {retOf(row.mean)}</div>
      {row.post != null ? <div className="font-mono text-brass tabular-nums">后验 {retOf(row.post)}</div> : null}
      {ahead ? (
        <div className="font-mono text-xs text-faint tabular-nums">
          <div>1σ {retOf(row.lo1)} – {retOf(row.hi1)}</div>
          <div>2σ {retOf(row.lo2)} – {retOf(row.hi2)}</div>
          <div>3σ {retOf(row.lo3)} – {retOf(row.hi3)}</div>
          <div>{row.n} 个年份</div>
        </div>
      ) : null}
    </div>
  );
}

export function PathChart({ path }: { path: PathForecast }) {
  const [ready, setReady] = useState(false);
  const [horizon, setHorizon] = useState<(typeof HORIZONS)[number]["sessions"]>(126);
  useEffect(() => setReady(true), []);

  const rows = useMemo(
    () => path.points.filter((point) => point.offset >= -horizon && point.offset <= horizon),
    [path.points, horizon],
  );
  const end = rows.find((point) => point.offset === horizon) ?? rows[rows.length - 1];
  const ticks = [-horizon, -Math.round(horizon / 2), 0, Math.round(horizon / 2), horizon];

  return (
    <section id="path" className="mb-4 scroll-mt-28 rounded-2xl border border-line bg-surface p-4 sm:p-6">
      <p className="font-serif text-xs tracking-widest text-brass uppercase">Path</p>
      <h2 className="text-xl font-semibold text-fg">历史，和往后的季节性路径</h2>
      <p className="mt-1 text-sm text-pretty text-muted">
        今天的收盘记为 100。左边是已经走过的实际走势。先验是各年等权的季节性路径。后验用贝叶斯公式，按今日、本周、本月、本季、本年五段涨跌与历史上同日的接近程度重新加权。五段会一起出现，相关的部分只算一次。1、2、3
        个标准差是加权之后的分布。未来日期按工作日顺延，不含交易所休市。对照用，不是价格目标。
      </p>
      {path.bayes ? (
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {path.bayes.evidences.map((item) => (
            <li key={item.key} className="rounded-xl border border-line px-3 py-2">
              <p className="text-xs text-faint">{item.label}</p>
              <p className={cn("font-mono text-lg tabular-nums", tone(item.current))}>{pct(item.current)}</p>
              <p className="text-xs text-muted">
                常态 {pct(item.avg)} · {sigma(item.z)}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-3 mb-3 flex gap-2 overflow-x-auto">
        {HORIZONS.map((item) => (
          <button
            key={item.sessions}
            type="button"
            aria-pressed={horizon === item.sessions}
            onClick={() => setHorizon(item.sessions)}
            className={cn(
              "min-h-11 shrink-0 rounded-full border px-4 text-sm",
              horizon === item.sessions ? "border-brass bg-brass-dim text-fg" : "border-line text-muted",
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <li className="text-brass">实际 / 后验</li>
        <li className="text-fg">先验</li>
        <li className="text-up">+1σ / +2σ / +3σ</li>
        <li className="text-down">−1σ / −2σ / −3σ</li>
        <li className="text-faint">
          {path.samples} 个对照年
          {path.bayes ? ` · 后验等效 ${path.bayes.effective.toFixed(1)} 年` : ""} · 锚在 {path.anchorIso}
        </li>
      </ul>
      {ready ? (
        <div className="h-72 w-full min-w-0 sm:h-80">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="var(--color-line)" vertical={false} />
              <XAxis
                dataKey="offset"
                type="number"
                domain={[-horizon, horizon]}
                ticks={ticks}
                tickFormatter={(value: number) => (value === 0 ? "今天" : value > 0 ? `+${value}` : String(value))}
                tick={{ fill: "var(--color-faint)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                width={44}
                tickFormatter={(value: number) => value.toFixed(0)}
                tick={{ fill: "var(--color-faint)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                domain={["auto", "auto"]}
              />
              <ReferenceLine y={100} stroke="var(--color-line)" />
              <ReferenceLine x={0} stroke="var(--color-brass)" />
              <Tooltip content={<Tip />} />
              <Line type="monotone" dataKey="lo3" stroke="var(--color-down)" strokeOpacity={0.35} strokeDasharray="2 3" dot={false} connectNulls strokeWidth={1} isAnimationActive={false} />
              <Line type="monotone" dataKey="hi3" stroke="var(--color-up)" strokeOpacity={0.35} strokeDasharray="2 3" dot={false} connectNulls strokeWidth={1} isAnimationActive={false} />
              <Line type="monotone" dataKey="lo2" stroke="var(--color-down)" strokeOpacity={0.6} strokeDasharray="5 4" dot={false} connectNulls strokeWidth={1.25} isAnimationActive={false} />
              <Line type="monotone" dataKey="hi2" stroke="var(--color-up)" strokeOpacity={0.6} strokeDasharray="5 4" dot={false} connectNulls strokeWidth={1.25} isAnimationActive={false} />
              <Line type="monotone" dataKey="lo1" stroke="var(--color-down)" strokeOpacity={0.9} dot={false} connectNulls strokeWidth={1.5} isAnimationActive={false} />
              <Line type="monotone" dataKey="hi1" stroke="var(--color-up)" strokeOpacity={0.9} dot={false} connectNulls strokeWidth={1.5} isAnimationActive={false} />
              <Line type="monotone" dataKey="mean" name="先验" stroke="var(--color-fg)" strokeDasharray="4 3" dot={false} connectNulls strokeWidth={1.25} isAnimationActive={false} />
              <Line type="monotone" dataKey="post" name="后验" stroke="var(--color-brass)" dot={false} connectNulls strokeWidth={2.25} isAnimationActive={false} />
              <Line type="monotone" dataKey="actual" name="实际" stroke="var(--color-brass)" dot={false} strokeWidth={2.25} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="h-72 rounded-xl bg-surface-2 sm:h-80" />
      )}
      {end?.mean != null ? (
        <p className="mt-3 text-sm text-pretty text-fg">
          往后 {end.offset} 个交易日，先验{" "}
          <span className="font-mono tabular-nums">{retOf(end.mean)}</span>
          {end.post != null ? (
            <>
              ，后验 <span className="font-mono tabular-nums">{retOf(end.post)}</span>
            </>
          ) : null}
          。1σ {retOf(end.lo1)} 到 {retOf(end.hi1)}，2σ {retOf(end.lo2)} 到 {retOf(end.hi2)}，3σ {retOf(end.lo3)} 到{" "}
          {retOf(end.hi3)}。
          {path.bayes ? " 标准差按后验权重。" : ""}
        </p>
      ) : (
        <p className="mt-3 text-sm text-faint">这个长度上，对照年份不够。</p>
      )}
    </section>
  );
}
