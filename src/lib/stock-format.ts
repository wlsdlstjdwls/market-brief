/**
 * 종목 브리핑 표기. **순수 함수만** 둔다.
 *
 * 값이 없으면 `-`를 찍는다. 원본의 `N/A`는 "미공시 또는 계산 불가"라 0과 다르다.
 */

const NF0 = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0 });
const NF1 = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const NF2 = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const DASH = "-";

/** 정수 (주가, 억원) */
export const fmtInt = (v: number | null | undefined): string =>
  v === null || v === undefined ? DASH : NF0.format(v);

/** 원 → 억원 정수 */
export const fmtEok = (won: number | null | undefined): string =>
  won === null || won === undefined ? DASH : NF0.format(Math.round(won / 1e8));

/** 배수 (PER, PBR). PER은 적자면 계산하지 않는다 */
export const fmtMultiple = (v: number | null | undefined, digits: 1 | 2 = 1): string =>
  v === null || v === undefined ? DASH : `${(digits === 2 ? NF2 : NF1).format(v)}배`;

/** 비율 (영업이익률, ROE). 부호를 붙이지 않는다 */
export const fmtRatio = (v: number | null | undefined): string =>
  v === null || v === undefined ? DASH : `${NF1.format(v)}%`;

/** 증감률. 양수에 `+`를 붙인다 */
export const fmtChange = (v: number | null | undefined): string =>
  v === null || v === undefined ? DASH : `${v > 0 ? "+" : ""}${NF1.format(v)}%`;

/** 증감 색. 국내 관례대로 오르면 빨강, 내리면 파랑 */
export const toneOf = (v: number | null | undefined): "up" | "down" | "" =>
  v === null || v === undefined || v === 0 ? "" : v > 0 ? "up" : "down";

/** 재무제표 구분 */
export const fsLabel = (fs: string): string => (fs === "OFS" ? "별도" : "연결");

/** `2026-11-12 12:03 KST` 처럼 원본이 적은 시각에서 `11.12 12:03`만 남긴다 */
export function runStamp(runAt: string): string {
  const m = runAt.match(/(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
  return m ? `${m[2]}.${m[3]} ${m[4]}:${m[5]}` : runAt;
}

/**
 * 과거 대비 변화. 방향을 글자로도 보이게 ▲▼를 붙인다 — 색만으로는 색각 이상이 있으면 못 읽는다.
 * `unit`이 `%p`면 비율 지표의 차이(영업이익률 40% → 52%는 +12.0%p), `%`면 증감률이다.
 */
export function fmtDelta(v: number | null | undefined, unit: "%" | "%p" = "%"): string {
  if (v === null || v === undefined) return DASH;
  if (Math.abs(v) < 0.05) return `0.0${unit}`;
  return `${v > 0 ? "▲" : "▼"} ${NF1.format(Math.abs(v))}${unit}`;
}

/* ---------- 통화 (2026-11-23, 해외 종목 추가) ---------- */

type Cur = "KRW" | "USD" | null | undefined;
const USD2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 해외 종목인가. 옛 적재분(국내)에는 통화 필드가 없다 — 없으면 원이다 */
export const isUsd = (cur: Cur): boolean => cur === "USD";

/** 금액 단위. 계산은 둘 다 1e8로 나눈다(억원, 억달러) */
export const unitOf = (cur: Cur): string => (isUsd(cur) ? "억달러" : "억원");

const NF_UP2 = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });
const NF_UP1 = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });

/**
 * 금액을 단위째 적는다 (2026-11-23 사용자 지적, "금액 단위가 안 나와 보기 힘들다").
 * 표 칸마다 `1.28조`, `3,456억`, `820만`처럼 크기에 맞는 단위를 붙인다. 해외는 뒤에 `달러`.
 * 1조 이상은 소수 둘째 자리(10조 이상은 첫째), 1억 이상은 억 단위 정수다.
 */
export function fmtAmt(v: number | null | undefined, cur: Cur): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  let s: string;
  if (a >= 1e12) s = `${(a >= 1e13 ? NF_UP1 : NF_UP2).format(a / 1e12)}조`;
  else if (a >= 1e8) s = `${NF0.format(Math.round(a / 1e8))}억`;
  else if (a >= 1e4) s = `${NF0.format(Math.round(a / 1e4))}만`;
  else s = NF0.format(a);
  if (s === "0억" || s === "0만" || s === "0") return "0";
  return `${sign}${s}${isUsd(cur) ? "달러" : ""}`;
}

/** 금액 + 단위. `fmtAmt`와 같다(옛 이름) */
export const fmtMoney = fmtAmt;

/** 주가 숫자만 (`16,730`, `127.95`) */
export const fmtPriceNum = (v: number | null | undefined, cur: Cur): string =>
  v === null || v === undefined ? DASH : isUsd(cur) ? USD2.format(v) : NF0.format(v);

/** 주가 + 통화 (`16,730원`, `$127.95`) */
export const fmtPrice = (v: number | null | undefined, cur: Cur): string =>
  v === null || v === undefined ? DASH : isUsd(cur) ? `$${USD2.format(v)}` : `${NF0.format(v)}원`;

/** 1년 성과 비교선의 지수 이름 */
export function indexLabel(market: string | null | undefined): string {
  if (market === "코스닥") return "코스닥 지수";
  if (market === "나스닥") return "나스닥 종합";
  if (market === "NYSE") return "S&P 500";
  return "코스피 지수";
}

/**
 * ETF 총보수 (%/년). 국내 상장 미국지수 ETF는 0.0068%처럼 소수 넷째 자리까지 내려가서 한 자리로 자르면 0.0%가 된다.
 * 0.1 미만은 유효 숫자 두 자리까지, 그 위는 두 자리 소수.
 */
export function fmtFee(v: number | null | undefined): string {
  if (v === null || v === undefined) return DASH;
  if (v >= 0.1) return `${v.toFixed(2)}%`;
  return `${Number(v.toPrecision(2))}%`;
}
