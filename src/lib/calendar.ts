/**
 * 증시 일정 (2026-12-24 추가, 사용자 지시 "증시 중요 일정을 한국, 미국으로 달력에").
 *
 * **순수 함수만 둔다** — 클라이언트 컴포넌트(CalendarView)도 이 파일을 쓴다. 가져오기는 calendar-sources.ts.
 *
 * 지면 구분:
 *   /calendar  — 새 지면. 기업 실적 일정이 있어 종목명이 나온다(사용자 결정 "실적인데 종목명 보여야지").
 *                추천, 목표가는 여기서도 싣지 않는다. 사실(일정, 예상치, 실제치)만 적는다
 *   홈 1주일 블록 — 뉴스 지면 안이다. **지표와 시장 일정만** 싣고 기업 실적은 넣지 않는다(절대 규칙 1)
 *
 * 숫자는 원천이 준 값만 쓴다. 없으면 비운다(추정 금지). "상회 / 하회"는 실제치와 예상치를 견준 사실 표기이고
 * "시장 반응"은 발표일 지수 등락을 세 단계로 나눈 것이다. 둘 다 권유가 아니다.
 */
import { nonTradingReason } from "./trading-day";

export type Country = "KR" | "US";
export type Verdict = "상회" | "부합" | "하회";
export type Tone = "긍정" | "중립" | "부정";

export type CalEvent = {
  id: string;
  /** 한국시간 날짜 YYYY-MM-DD */
  date: string;
  /** 한국시간 HH:MM. 시각이 없는 일정(만기일, 휴장, 실적 예상일)은 null */
  time: string | null;
  country: Country;
  kind: "지표" | "통화정책" | "시장" | "실적";
  title: string;
  /** 처음 보는 사람도 알 수 있게 풀어 쓴 한 줄 */
  desc: string;
  hot: boolean;
  actual: string | null;
  forecast: string | null;
  previous: string | null;
  verdict: Verdict | null;
  reaction: { tone: Tone; basis: string } | null;
  /** 확정 일정이 아니라 과거 패턴으로 잡은 예상일 */
  est?: boolean;
  href?: string;
};

export const COUNTRY_LABEL: Record<Country, string> = { KR: "한국", US: "미국" };

/* ---------- 날짜 ---------- */

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const utc = (date: string) => new Date(`${date}T00:00:00Z`);

/** 그 순간의 한국시간 날짜와 시각 */
export function kstParts(at: Date | string): { date: string; time: string } {
  const t = new Date(new Date(at).getTime() + 9 * 3600_000);
  return { date: ymd(t), time: `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}` };
}

export function addDays(date: string, n: number): string {
  const d = utc(date);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}

export const daysBetween = (from: string, to: string) => Math.round((utc(to).getTime() - utc(from).getTime()) / 86400_000);

/** 그 날짜가 든 주의 월요일. 주말이면 다음 주 월요일(홈 블록이 "다가오는 한 주"를 보이게) */
export function weekStart(date: string): string {
  const day = utc(date).getUTCDay();
  if (day === 6) return addDays(date, 2);
  if (day === 0) return addDays(date, 1);
  return addDays(date, 1 - day);
}

export const monthOf = (date: string) => date.slice(0, 7);

export function addMonths(month: string, n: number): string {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return ymd(d).slice(0, 7);
}

/** 그 날짜가 든 주의 월요일(주말도 그 주로 친다) */
export function mondayOf(date: string): string {
  const day = utc(date).getUTCDay();
  return addDays(date, day === 0 ? -6 : 1 - day);
}

/** 달력 격자. 월~일 일곱 칸짜리 주의 배열이고 그 달 밖 날짜도 채운다 */
export function monthWeeks(month: string): string[][] {
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const weeks: string[][] = [];
  for (let mon = mondayOf(`${month}-01`); mon <= last; mon = addDays(mon, 7)) {
    weeks.push([0, 1, 2, 3, 4, 5, 6].map((i) => addDays(mon, i)));
  }
  return weeks;
}

/* ---------- 지표 표 ----------
   원천(트레이딩뷰 경제 캘린더)의 title을 그대로 열쇠로 쓴다. 여기 없는 지표는 싣지 않는다 —
   원천은 한 달에 미국만 300건 넘게 준다. 새로 넣을 때는 이름과 설명을 같이 적는다. */

type Spec = {
  name: string;
  desc: string;
  hot?: boolean;
  kind?: CalEvent["kind"];
  /** 기간(11월, 3분기)을 제목 앞에 붙이지 않는다 */
  noPeriod?: boolean;
  /** 값 표기를 따로 정한다(기본은 값 + 단위) */
  fmt?: (v: number) => string;
};

const signed1 = (v: number) => `${(v / 10).toFixed(1)}만 명`;

export const INDICATORS: Record<Country, Record<string, Spec>> = {
  US: {
    "Interest Rate": {
      name: "FOMC 금리 결정",
      desc: "미국 중앙은행(연준)이 기준금리를 정합니다. 전 세계 증시가 가장 크게 보는 일정입니다.",
      hot: true,
      kind: "통화정책",
      noPeriod: true,
    },
    "Inflation Rate YoY": {
      name: "CPI 소비자물가",
      desc: "미국 물가가 1년 전보다 얼마나 올랐는지 봅니다. 금리 전망을 좌우합니다.",
      hot: true,
    },
    "Core Inflation Rate YoY": {
      name: "근원 CPI",
      desc: "값이 크게 출렁이는 식품과 에너지를 뺀 소비자물가입니다. 1년 전 대비.",
    },
    "PPI MoM": {
      name: "PPI 생산자물가",
      desc: "기업이 받는 값이 한 달 전보다 얼마나 올랐는지 봅니다. 소비자물가보다 먼저 움직입니다.",
    },
    "Retail Sales MoM": {
      name: "소매판매",
      desc: "미국 사람들이 물건을 얼마나 샀는지 보는 소비 지표입니다. 한 달 전 대비.",
    },
    "Non Farm Payrolls": {
      name: "고용보고서",
      desc: "미국 일자리(농업 제외)가 한 달에 얼마나 늘었는지 봅니다. 경기와 금리 전망을 함께 보는 지표입니다.",
      hot: true,
      fmt: signed1,
    },
    "Unemployment Rate": { name: "실업률", desc: "일할 뜻이 있는 사람 중 일자리가 없는 사람의 비율입니다." },
    "Core PCE Price Index MoM": {
      name: "근원 PCE 물가",
      desc: "개인소비지출 물가입니다. 연준이 금리를 정할 때 가장 무겁게 보는 물가 지표입니다. 한 달 전 대비.",
      hot: true,
    },
    "GDP Growth Rate QoQ Adv": {
      name: "GDP 성장률 속보",
      desc: "미국 경제가 직전 분기보다 얼마나 컸는지(연율)의 첫 발표입니다.",
      hot: true,
    },
    "GDP Growth Rate QoQ 2nd Est": { name: "GDP 성장률 잠정", desc: "미국 분기 성장률(연율)의 두 번째 발표입니다." },
    "GDP Growth Rate QoQ Final": { name: "GDP 성장률 확정", desc: "미국 분기 성장률(연율)의 마지막 발표입니다." },
    "ISM Manufacturing PMI": {
      name: "ISM 제조업 지수",
      desc: "제조업 경기를 기업에 물어 만든 지수입니다. 50보다 높으면 확장, 낮으면 위축입니다.",
    },
    "ISM Services PMI": {
      name: "ISM 서비스업 지수",
      desc: "서비스업 경기를 기업에 물어 만든 지수입니다. 50보다 높으면 확장, 낮으면 위축입니다.",
    },
    "Michigan Consumer Sentiment Prel": {
      name: "미시간대 소비자심리",
      desc: "미국 소비자가 경기를 어떻게 느끼는지 물어 만든 지수의 잠정치입니다.",
    },
  },
  KR: {
    "Interest Rate Decision": {
      name: "금통위 기준금리 결정",
      desc: "한국은행 금융통화위원회가 기준금리를 정합니다.",
      hot: true,
      kind: "통화정책",
      noPeriod: true,
    },
    "Inflation Rate YoY": { name: "소비자물가", desc: "한국 물가가 1년 전보다 얼마나 올랐는지 봅니다." },
    "Exports YoY": {
      name: "수출입 동향",
      desc: "한 달 수출이 1년 전보다 얼마나 늘었는지 봅니다. 한국 경기를 가장 빨리 보여 주는 지표입니다.",
    },
    "Unemployment Rate": { name: "고용동향", desc: "한국의 실업률입니다." },
    "GDP Growth Rate QoQ Adv": {
      name: "GDP 성장률 속보",
      desc: "한국 경제가 직전 분기보다 얼마나 컸는지의 첫 발표입니다.",
      hot: true,
    },
    "Consumer Confidence": {
      name: "소비자심리지수",
      desc: "소비자가 경기를 어떻게 느끼는지 물어 만든 지수입니다. 100보다 높으면 낙관입니다.",
    },
  },
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `Nov. 2026` → `11월`, `Q3 2026` → `3분기`. 그 밖은 빈 문자열 */
export function periodKo(period: string | null | undefined): string {
  const p = (period ?? "").trim();
  const q = /^Q([1-4])\b/.exec(p);
  if (q) return `${q[1]}분기`;
  const m = /^([A-Z][a-z]{2})[a-z]*\.?\s+\d{4}$/.exec(p);
  const i = m ? MONTHS.indexOf(m[1]) : -1;
  return i >= 0 ? `${i + 1}월` : "";
}

/** 원천이 주는 한 줄. 쓰는 필드만 적는다 */
export type RawIndicator = {
  id?: string;
  title?: string;
  country?: string;
  date?: string;
  period?: string | null;
  actual?: number | null;
  forecast?: number | null;
  previous?: number | null;
  unit?: string | null;
  scale?: string | null;
};

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function fmtValue(v: number | null | undefined, raw: RawIndicator, spec: Spec): string | null {
  if (!isNum(v)) return null;
  if (spec.fmt) return spec.fmt(v);
  const unit = raw.unit === "%" ? "%" : "";
  const scale = raw.scale === "K" ? "천" : raw.scale === "M" ? "백만" : raw.scale === "B" ? "십억" : "";
  return `${v.toLocaleString("en-US", { maximumFractionDigits: 3 })}${scale}${unit}`;
}

/** 실제치와 예상치를 견준다. 둘 중 하나라도 없으면 null */
export function verdictOf(actual: number | null | undefined, forecast: number | null | undefined): Verdict | null {
  if (!isNum(actual) || !isNum(forecast)) return null;
  const diff = Math.round((actual - forecast) * 1000) / 1000;
  return diff > 0 ? "상회" : diff < 0 ? "하회" : "부합";
}

/** 원천 한 줄 → 일정. 표에 없는 지표, 날짜가 없는 줄은 null */
export function toIndicatorEvent(raw: RawIndicator): CalEvent | null {
  const country = raw.country === "KR" || raw.country === "US" ? raw.country : null;
  if (!country || !raw.title || !raw.date) return null;
  const spec = INDICATORS[country][raw.title];
  if (!spec) return null;
  const at = new Date(raw.date);
  if (Number.isNaN(at.getTime())) return null;
  const { date, time } = kstParts(at);
  const period = spec.noPeriod ? "" : periodKo(raw.period);
  return {
    id: `i-${raw.id ?? `${country}-${raw.title}-${date}`}`,
    date,
    time,
    country,
    kind: spec.kind ?? "지표",
    title: period ? `${period} ${spec.name}` : spec.name,
    desc: spec.desc,
    hot: !!spec.hot,
    actual: fmtValue(raw.actual, raw, spec),
    forecast: fmtValue(raw.forecast, raw, spec),
    previous: fmtValue(raw.previous, raw, spec),
    verdict: verdictOf(raw.actual, raw.forecast),
    reaction: null,
  };
}

/* ---------- 시장 반응 ---------- */

/** 이만큼(%) 넘게 움직여야 긍정, 부정으로 적는다. 그 안쪽은 중립 */
export const REACTION_BAND = 0.5;

export function reactionOf(chgPct: number, indexName: string): { tone: Tone; basis: string } {
  const tone: Tone = chgPct >= REACTION_BAND ? "긍정" : chgPct <= -REACTION_BAND ? "부정" : "중립";
  return { tone, basis: `발표일 ${indexName} ${chgPct > 0 ? "+" : ""}${chgPct.toFixed(2)}%` };
}

/* ---------- FOMC 일정 (연준 공식 페이지) ---------- */

const MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** 그 날짜(UTC 기준 낮)에 미국 동부가 서머타임인가. 3월 둘째 일요일 ~ 11월 첫째 일요일 */
export function usDst(date: string): boolean {
  const y = Number(date.slice(0, 4));
  const nthSunday = (month: number, n: number) => {
    const first = new Date(Date.UTC(y, month, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + (n - 1) * 7;
  };
  const start = `${y}-03-${pad(nthSunday(2, 2))}`;
  const end = `${y}-11-${pad(nthSunday(10, 1))}`;
  return date >= start && date < end;
}

/**
 * 연준 일정 페이지 HTML → 회의 마지막 날(미국 날짜) 목록.
 * 한 줄이 `<strong>January</strong> … fomc-meeting__date">26-27` 꼴이고 연도는 앞선 `2027 FOMC Meetings` 머리에서 온다.
 * 달이 걸친 회의는 `Apr/May` + `30-1`로 적힌다.
 */
export function parseFomc(html: string): string[] {
  const out: string[] = [];
  const re = /(\d{4}) FOMC Meetings|fomc-meeting__month[^>]*>\s*<strong>([^<]+)<\/strong>[\s\S]*?fomc-meeting__date[^>]*>\s*([^<]+)</g;
  let year = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1]) {
      year = Number(m[1]);
      continue;
    }
    if (!year) continue;
    const months = m[2].split("/").map((s) => MONTH_FULL.findIndex((f) => f.startsWith(s.trim().slice(0, 3))));
    const days = (m[3].match(/\d+/g) ?? []).map(Number);
    const month = months[months.length - 1];
    const day = days[days.length - 1];
    // 날짜 칸에 "(notation vote)"처럼 회의가 아닌 줄이 섞인다. 숫자 둘이 아니면 건너뛴다
    if (month < 0 || !day || days.length < 2 || /unscheduled|notation/i.test(m[3])) continue;
    out.push(`${year}-${pad(month + 1)}-${pad(day)}`);
  }
  return [...new Set(out)].sort();
}

/** 회의 마지막 날(미국 날짜) → 일정. 성명은 미 동부 14:00에 나온다 */
export function fomcEvent(usDate: string): CalEvent {
  const at = new Date(`${usDate}T${usDst(usDate) ? 18 : 19}:00:00Z`);
  const { date, time } = kstParts(at);
  const spec = INDICATORS.US["Interest Rate"];
  return {
    id: `fomc-${usDate}`,
    date,
    time,
    country: "US",
    kind: "통화정책",
    title: spec.name,
    desc: spec.desc,
    hot: true,
    actual: null,
    forecast: null,
    previous: null,
    verdict: null,
    reaction: null,
  };
}

/* ---------- 만기일, 휴장일 (계산) ---------- */

/**
 * 그 달 코스피200 옵션 만기일. 둘째 목요일이고 휴장이면 앞선 거래일로 당긴다.
 * 3, 6, 9, 12월은 선물 만기가 겹친다(동시 만기일).
 */
export function expiryEvent(month: string): CalEvent {
  const first = utc(`${month}-01`).getUTCDay();
  let date = `${month}-${pad(1 + ((4 - first + 7) % 7) + 7)}`;
  while (nonTradingReason(date)) date = addDays(date, -1);
  const both = [3, 6, 9, 12].includes(Number(month.slice(5)));
  return {
    id: `expiry-${month}`,
    date,
    time: null,
    country: "KR",
    kind: "시장",
    title: both ? "선물, 옵션 동시 만기일" : "코스피200 옵션 만기일",
    desc: both
      ? "지수 선물과 옵션 계약이 같은 날 끝납니다(3, 6, 9, 12월 둘째 목요일). 장 막판에 거래가 몰려 지수가 출렁일 수 있습니다."
      : "코스피200 지수 옵션 계약이 끝나는 날입니다(매달 둘째 목요일). 장 막판에 거래가 몰릴 수 있습니다.",
    hot: both,
    actual: null,
    forecast: null,
    previous: null,
    verdict: null,
    reaction: null,
  };
}

export function holidayEvent(date: string): CalEvent {
  return {
    id: `closed-${date}`,
    date,
    time: null,
    country: "KR",
    kind: "시장",
    title: "증시 휴장",
    desc: "한국거래소가 쉬는 날입니다. 코스피, 코스닥 거래가 없습니다.",
    hot: false,
    actual: null,
    forecast: null,
    previous: null,
    verdict: null,
    reaction: null,
  };
}

/* ---------- 기업 실적 (종목 브리핑의 예상일) ---------- */

export type EarnSource = { code: string; name: string; cur: "KRW" | "USD"; mcap: number | null; nextEarn: string | null; kind?: string };

/** 나라마다 시가총액 위에서 이만큼만 싣는다. 관심종목이 300개가 넘어 다 실으면 달력이 실적으로 덮인다 */
export const EARN_TOP = 20;

export function earningEvents(cards: EarnSource[], from: string, to: string): CalEvent[] {
  const pick = (cur: "KRW" | "USD") =>
    cards
      .filter((c) => c.kind !== "etf" && c.cur === cur && isNum(c.mcap))
      .sort((a, b) => (b.mcap as number) - (a.mcap as number))
      .slice(0, EARN_TOP);
  return [...pick("KRW"), ...pick("USD")]
    // 예상일이 주말이나 한국 휴장일에 떨어지면 싣지 않는다. 원천이 지난 발표 날짜에서 미룬 값이라 그런 날이 나오는데, 그날 발표는 없다
    .filter((c) => c.nextEarn && /^\d{4}-\d{2}-\d{2}$/.test(c.nextEarn) && c.nextEarn >= from && c.nextEarn <= to)
    .filter((c) => (c.cur === "KRW" ? !nonTradingReason(c.nextEarn as string) : ![0, 6].includes(utc(c.nextEarn as string).getUTCDay())))
    .map((c) => ({
      id: `earn-${c.code}-${c.nextEarn}`,
      date: c.nextEarn as string,
      time: null,
      country: c.cur === "KRW" ? ("KR" as const) : ("US" as const),
      kind: "실적" as const,
      title: `${c.name} 실적 (예상일)`,
      desc: "지난 발표 날짜로 잡은 예상일입니다. 회사가 일정을 확정하면 날짜가 바뀔 수 있습니다.",
      hot: false,
      actual: null,
      forecast: null,
      previous: null,
      verdict: null,
      reaction: null,
      est: true,
      href: `/stocks/${c.code}`,
    }));
}

/* ---------- 묶기 ---------- */

/** 날짜, 시각 순. 시각 없는 일정이 그날 맨 위, 같은 시각이면 중요 일정이 먼저 */
export function sortEvents(list: CalEvent[]): CalEvent[] {
  return [...list].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.time ?? "").localeCompare(b.time ?? "") ||
      Number(b.hot) - Number(a.hot) ||
      a.title.localeCompare(b.title, "ko"),
  );
}

/**
 * 연준 페이지에서 온 FOMC 일정 중, 원천 지표에 같은 날 금리 결정이 이미 있는 것은 뺀다.
 * (지표 쪽이 예상치와 실제치를 들고 있다. 연준 페이지는 먼 달 일정을 채우는 용도다)
 */
export function mergeFomc(indicators: CalEvent[], fomc: CalEvent[]): CalEvent[] {
  const have = new Set(indicators.filter((e) => e.country === "US" && e.kind === "통화정책").map((e) => e.date));
  return [...indicators, ...fomc.filter((e) => !have.has(e.date))];
}

export function groupByDate(list: CalEvent[]): Map<string, CalEvent[]> {
  const map = new Map<string, CalEvent[]>();
  for (const e of list) map.set(e.date, [...(map.get(e.date) ?? []), e]);
  return map;
}
