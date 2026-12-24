/**
 * 증시 일정 가져오기. 표도 크론도 없다 — 페이지가 구워질 때(ISR) 원천을 직접 부르고 Next의 fetch 캐시가 붙든다.
 *
 * | 무엇 | 원천 | 캐시 |
 * |---|---|---|
 * | 한국, 미국 지표(일정, 예상, 실제, 이전) | 트레이딩뷰 경제 캘린더(비공식, 키 없음) | 30분 |
 * | FOMC 회의 일정 | 연준 공식 페이지 | 하루 |
 * | 옵션 만기일, 한국 휴장일 | 계산 + data/krx-holidays.json | - |
 * | 시장 반응(발표일 지수 등락) | Yahoo 일봉 | 30분 |
 * | 기업 실적 예상일 | 종목 브리핑 최신 회차(fin_stock.snap.next_earn) | DB |
 *
 * 원천 하나가 막혀도 나머지는 그린다. 막힌 원천 이름은 `fails`로 돌려 화면이 적는다.
 * **빈 값을 추정으로 채우지 않는다.**
 *
 * 없는 것(2026-12-24 기준): 미국 증시 휴장일, 기업 실적의 확정 일정과 예상치, "일정 변경" 표시(지난 값을 쌓는 표가 없다).
 */
import { cache } from "react";
import table from "../../data/krx-holidays.json";
import {
  addDays,
  addMonths,
  earningEvents,
  expiryEvent,
  fomcEvent,
  holidayEvent,
  kstParts,
  mergeFomc,
  monthOf,
  parseFomc,
  reactionOf,
  sortEvents,
  toIndicatorEvent,
  type CalEvent,
  type RawIndicator,
} from "./calendar";

const UA = "Mozilla/5.0 (compatible; thebriefing.kr)";
const HALF_HOUR = 1800;

export type CalendarData = {
  /** 구운 시점의 한국 날짜. 화면은 브라우저 시계로 다시 잡는다 */
  today: string;
  from: string;
  to: string;
  events: CalEvent[];
  fails: string[];
};

async function indicators(from: string, to: string): Promise<CalEvent[]> {
  const url =
    `https://economic-calendar.tradingview.com/events?from=${from}T00:00:00.000Z&to=${to}T23:59:59.000Z` +
    `&countries=US,KR&minImportance=0`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json", Origin: "https://www.tradingview.com", Referer: "https://www.tradingview.com/" },
    next: { revalidate: HALF_HOUR },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = ((await res.json()) as { result?: RawIndicator[] }).result ?? [];
  return rows.map(toIndicatorEvent).filter((e): e is CalEvent => !!e);
}

async function fomc(from: string, to: string): Promise<CalEvent[]> {
  const res = await fetch("https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm", {
    headers: { "User-Agent": UA, Accept: "text/html" },
    next: { revalidate: 86400 },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseFomc(await res.text())
    .map(fomcEvent)
    .filter((e) => e.date >= from && e.date <= to);
}

/** 지수 일봉 → 날짜별 전일 대비 등락률(%). 날짜는 거래소 현지 날짜 */
async function dayChanges(symbol: string): Promise<Map<string, number>> {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=6mo&interval=1d`, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    next: { revalidate: HALF_HOUR },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const r = ((await res.json()) as { chart?: { result?: Array<Record<string, unknown>> } }).chart?.result?.[0];
  const ts = (r?.timestamp as number[] | undefined) ?? [];
  const close = ((r?.indicators as { quote?: Array<{ close?: Array<number | null> }> } | undefined)?.quote?.[0]?.close) ?? [];
  const offset = Number((r?.meta as { gmtoffset?: number } | undefined)?.gmtoffset ?? 0);
  const out = new Map<string, number>();
  let prev: number | null = null;
  for (let i = 0; i < ts.length; i++) {
    const c = close[i];
    if (typeof c !== "number") continue;
    if (prev) out.set(new Date((ts[i] + offset) * 1000).toISOString().slice(0, 10), (c / prev - 1) * 100);
    prev = c;
  }
  return out;
}

/**
 * 중요 일정 중 실제치가 나온 것에 발표일 지수 등락을 붙인다.
 * 한국 일정은 그날 코스피, 미국 일정은 그 발표가 나온 미국 거래일의 S&P500이다(한국시간 자정 넘은 발표는 전날 미국장).
 */
function withReactions(list: CalEvent[], kospi: Map<string, number> | null, spx: Map<string, number> | null): CalEvent[] {
  return list.map((e) => {
    if (!e.hot || !e.actual) return e;
    const map = e.country === "KR" ? kospi : spx;
    // 미국 발표는 한국시간 21시 이후 ~ 다음 날 새벽이다. 새벽(09시 전) 발표는 미국 날짜로 하루 전이다
    const day = e.country === "US" && e.time && e.time < "09:00" ? addDays(e.date, -1) : e.date;
    const chg = map?.get(day);
    return typeof chg === "number" ? { ...e, reaction: reactionOf(chg, e.country === "KR" ? "코스피" : "S&P500") } : e;
  });
}

const settle = async <T,>(name: string, p: Promise<T>, fails: string[]): Promise<T | null> => {
  try {
    return await p;
  } catch (err) {
    console.warn(`[calendar] ${name} 실패: ${err instanceof Error ? err.message : err}`);
    fails.push(name);
    return null;
  }
};

/**
 * 지표와 시장 일정. **종목명이 없다** — 홈 1주일 블록(뉴스 지면)이 이것만 읽는다.
 * 범위는 지난달 1일부터 석 달 뒤 말일까지.
 */
export const getMarketCalendar = cache(async (): Promise<CalendarData> => {
  const today = kstParts(new Date()).date;
  const month = monthOf(today);
  const from = `${addMonths(month, -1)}-01`;
  const to = addDays(`${addMonths(month, 4)}-01`, -1);
  const fails: string[] = [];

  const [ind, fed, kospi, spx] = await Promise.all([
    settle("경제 지표", indicators(from, to), fails),
    settle("FOMC 일정", fomc(from, to), fails),
    settle("코스피 등락", dayChanges("^KS11"), fails),
    settle("S&P500 등락", dayChanges("^GSPC"), fails),
  ]);

  const months = [-1, 0, 1, 2, 3].map((n) => addMonths(month, n));
  const fixed = [
    ...months.map(expiryEvent),
    ...(table.holidays as string[]).filter((d) => d >= from && d <= to).map(holidayEvent),
  ];
  const events = sortEvents([...withReactions(mergeFomc(ind ?? [], fed ?? []), kospi, spx), ...fixed]);
  return { today, from, to, events, fails };
});

/**
 * 증시 일정 지면(/calendar)용. 위에 기업 실적 예상일을 더한다. 종목명이 들어가므로 뉴스 지면에서 부르지 않는다.
 * DB를 읽는 자리라 stock-queries를 여기서만 늦게 들여온다(홈이 이 파일을 불러도 DB 질의가 안 나가게).
 */
export const getFullCalendar = cache(async (): Promise<CalendarData> => {
  const base = await getMarketCalendar();
  const fails = [...base.fails];
  const week = await settle(
    "기업 실적 일정",
    import("./stock-queries").then((m) => m.getLatestWeek()),
    fails,
  );
  const earn = week ? earningEvents(week.cards, base.from, base.to) : [];
  return { ...base, fails, events: sortEvents([...base.events, ...earn]) };
});
