/**
 * 중간 브리핑 감지용 시세. **서버에서만 부른다**(`/api/cron/flash`).
 *
 * 원천은 Yahoo chart 일봉 하나다(키 없음). 지수 그래프(`quotes.ts`의 candles)와 같은 원천이다.
 *   ^KS11 코스피, ^KQ11 코스닥, NQ=F 나스닥100 선물(거의 24시간 거래, 미 동부 18:00에 세션이 바뀐다)
 *
 * 전일 종가는 직전 일봉의 종가다. `chartPreviousClose`는 조회 구간 첫 봉의 전날 값이라 쓰면 안 된다.
 * 막히면 null이다. 추정값으로 채우지 않는다 — 그 시장은 이번 회에 판정하지 않는다.
 */
import { avgRangePct, thresholdOf, type FlashMarket, type MarketSnap } from "./flash";

const SYMBOL: Record<FlashMarket, string> = { KOSPI: "^KS11", KOSDAQ: "^KQ11", NQ: "NQ=F" };

/**
 * 마지막 1분봉이 이보다 오래면 장이 쉬는 중으로 본다(주말, 휴장, 선물 정산 시간).
 * Yahoo의 국내 지수 meta(regularMarketTime, regularMarketPrice)는 20분쯤 늦다(2026-12-04 실측).
 * 1분봉은 5분 안쪽이라 현재가와 장중 고저는 1분봉에서 읽는다.
 */
const STALE_MIN = 30;

type Chart = {
  chart?: {
    result?: Array<{
      timestamp?: number[];
      indicators?: { quote?: Array<{ high?: Array<number | null>; low?: Array<number | null>; close?: Array<number | null> }> };
    }>;
  };
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);

async function bars(market: FlashMarket, range: string, interval: string) {
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(SYMBOL[market])}?range=${range}&interval=${interval}`,
    {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; thebriefing.kr)", Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    },
  );
  if (!res.ok) return [];
  const r = ((await res.json()) as Chart).chart?.result?.[0];
  const q = r?.indicators?.quote?.[0];
  if (!r?.timestamp || !q) return [];
  return r.timestamp
    .map((t, i) => ({ t: t * 1000, high: num(q.high?.[i]), low: num(q.low?.[i]), close: num(q.close?.[i]) }))
    .filter((b) => [b.high, b.low, b.close].every((v) => Number.isFinite(v) && v > 0));
}

export async function flashSnap(market: FlashMarket, now = new Date()): Promise<MarketSnap | null> {
  try {
    const [daily, minute] = await Promise.all([bars(market, "3mo", "1d"), bars(market, "1d", "1m")]);
    if (daily.length < 3 || !minute.length) return null;

    const last = minute[minute.length - 1];
    if (now.getTime() - last.t > STALE_MIN * 60_000) return null;

    /*
     * 일봉의 마지막 봉이 보통 지금 진행 중인 날(세션)이다. 전일 종가와 평균은 그 앞 완결 봉으로 낸다.
     * 장 시작 직후에는 오늘 일봉이 아직 없을 수 있다 — 그때 마지막 봉을 빼면 전일 종가가 이틀 전 값이 된다.
     * 일봉 시각(국내 09:00 KST, 선물 00:00 ET)이 첫 1분봉(국내 09:00, 선물 전날 18:00 ET)보다
     * 12시간 넘게 앞이면 오늘 봉이 없는 것으로 본다.
     */
    const lastDaily = daily[daily.length - 1];
    const hasToday = lastDaily.t >= minute[0].t - 12 * 3_600_000;
    const done = hasToday ? daily.slice(0, -1) : daily;
    if (done.length < 2) return null;
    const prevClose = done[done.length - 1].close;
    const dayHigh = Math.max(hasToday ? lastDaily.high : -Infinity, ...minute.map((b) => b.high));
    const dayLow = Math.min(hasToday ? lastDaily.low : Infinity, ...minute.map((b) => b.low));

    return {
      market,
      price: last.close,
      dayHigh,
      dayLow,
      prevClose,
      thresholdPct: thresholdOf(market, market === "NQ" ? null : avgRangePct(done)),
    };
  } catch {
    return null;
  }
}
