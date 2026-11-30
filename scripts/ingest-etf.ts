/**
 * ETF 수집 + 적재 (2026-11-30 사용자 지시 "한국 ETF, 미국 ETF도, 수집이랑 주마다 리포팅도").
 * 목록은 `data/etf-watchlist.json`. **최신 회차 안에** 넣는다 — 회차(`fin_run`)는 국내 토요일 판이 만든다.
 *
 *   npx tsx --env-file=.env.local scripts/ingest-etf.ts [--date 2026-11-28] [--dry-run]
 *
 * 원천 (키 없음)
 *   시세   국내 상장 = 다음 금융 일별 시세, 미국 상장 = Yahoo (`quotes.ts`의 `stockCandles`, 종목 차트와 같은 길)
 *   비교   Yahoo 지수 주봉 (`indexCandles`)
 *   정보   국내 상장 = 네이버 `m.stock.naver.com/api/stock/{코드}/etfAnalysis` (기초지수, 운용사, 총보수, NAV, 괴리율,
 *          추적오차, 분배금, 구성 종목 상위 10, 업종 비중)
 *          미국 상장 = 네이버 `api.stock.naver.com/stock/{코드}/basic` (시가총액, 배당수익률). 총보수는 원천이 없어 비운다
 *
 * 그 회차의 ETF 줄(`detail->>'kind' = 'etf'`)만 지우고 다시 넣는다. 국내, 해외 종목 줄은 건드리지 않는다.
 * **토요일 워크플로는 국내 적재, 해외 적재 뒤에 이걸 돌리고, 그 뒤에 배당 내역(`fetch-div.ts`)을 돈다**
 * (국내 적재가 회차를 통째로 갈아 끼우므로 순서가 바뀌면 ETF 줄이 지워진다).
 * 추천 문구는 만들지 않는다. 숫자만 싣는다.
 */
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { indexCandles, stockCandles, type Candle } from "../src/lib/quotes";
import { toCard, WEEKLY_KEEP, type EtfInfo, type Stock } from "../src/lib/stocks";

const argv = process.argv.slice(2);
const opt = (n: string) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const rowsOf = <T>(res: unknown): T[] =>
  (Array.isArray(res) ? res : (res as { rows: T[] }).rows) as T[];

/**
 * `tax`: "kr" = 국내 주식형(국내 상장, 매매차익 비과세). 없으면 과세형(해외, 채권, 원자재, 파생 섞인 커버드콜 등)으로 본다.
 * 포트폴리오 계산기(`/portfolio`)가 일반계좌 매매차익 세금을 가를 때 쓴다. 미국 상장은 이 값을 보지 않는다.
 */
type Entry = { group: string; name: string; code: string; naver?: string; bench: string; tax?: "kr" };

/** 일봉 → 주봉 (그 주 월요일 기준, 마지막 종가). 다음 금융을 한 번만 부르려고 여기서 묶는다 */
function toWeekly(days: Candle[]): Candle[] {
  const out: Candle[] = [];
  let k = "";
  for (const x of days) {
    const kk = weekKey(x.d);
    const last = out[out.length - 1];
    if (kk !== k || !last) {
      out.push({ ...x });
      k = kk;
    } else {
      last.h = Math.max(last.h, x.h);
      last.l = Math.min(last.l, x.l);
      last.c = x.c;
    }
  }
  return out;
}

const BENCH_NAME: Record<string, string> = {
  KOSPI: "코스피",
  KOSDAQ: "코스닥",
  GSPC: "S&P500",
  IXIC: "나스닥",
  DJI: "다우존스",
};

/** 네이버 업종 코드 → 화면 이름 */
const SECTOR_KO: Record<string, string> = {
  IT: "정보기술",
  INDUSTRIALS: "산업재",
  FINANCIALS: "금융",
  CONSUMER_DISCRETIONARY: "경기소비재",
  COMMUNICATION: "커뮤니케이션",
  HEALTHCARE: "헬스케어",
  MATERIALS: "소재",
  CONSUMER_STAPLES: "필수소비재",
  ENERGY: "에너지",
  UTILITIES: "유틸리티",
  REAL_ESTATE: "부동산",
  UNCLASSIFIED: "기타",
};

const UA = { "User-Agent": "Mozilla/5.0", Accept: "application/json" };

async function json(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const j = (await res.json()) as unknown;
    return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const num = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const n = Number(v.replace(/[,%\s]/g, ""));
    return v.trim() && Number.isFinite(n) ? n : null;
  }
  return null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
/** 원천 설명문에 `<br>`이 섞여 온다. 화면은 글자로만 그리므로 태그를 걷는다 */
const plain = (v: unknown): string | null =>
  str(typeof v === "string" ? v.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ") : v);
const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

/** 국내 상장 ETF 정보 */
async function krInfo(code: string): Promise<{ info: Omit<EtfInfo, "bench" | "benchName">; aum: number | null } | null> {
  const d = await json(`https://m.stock.naver.com/api/stock/${code}/etfAnalysis`);
  if (!d || !d.itemCode) return null;
  const div = (d.dividend ?? {}) as Record<string, unknown>;
  const listed = str(d.listedDate);
  const sign = d.deviationSign === "-" ? -1 : 1;
  const dev = num(d.deviationRate);
  return {
    aum: num(d.marketValueRaw),
    info: {
      base: str(d.etfBaseIndex),
      issuer: str(d.issuerName)?.replace(/\(ETF\)$/, "") ?? null,
      listed: listed && /^\d{8}$/.test(listed) ? `${listed.slice(0, 4)}-${listed.slice(4, 6)}-${listed.slice(6)}` : null,
      fee: num(d.totalFee),
      nav: num(d.nav),
      premium: dev === null ? null : sign * dev,
      trackErr: num(d.chaseErrorRate),
      summary: plain(d.etfSummary),
      distTtm: num(div.dividendPerShareTtm),
      distYield: num(div.dividendYieldTtm),
      distMonths: str(div.dividendMonthThisYear),
      holdings: (Array.isArray(d.etfTop10MajorConstituentAssets) ? d.etfTop10MajorConstituentAssets : [])
        .map((h: Record<string, unknown>) => ({ name: str(h.itemName) ?? "", w: num(h.etfWeight) }))
        .filter((h) => h.name)
        .slice(0, 10),
      sectors: (Array.isArray(d.sectorPortfolioList) ? d.sectorPortfolioList : [])
        .map((x: Record<string, unknown>) => ({
          k: SECTOR_KO[String(x.detailTypeCode)] ?? String(x.detailTypeCode),
          w: num(x.weight) ?? 0,
        }))
        .filter((x) => x.w > 0),
    },
  };
}

/** 미국 상장 ETF 정보 */
async function usInfo(naverCode: string): Promise<{ info: Omit<EtfInfo, "bench" | "benchName">; aum: number | null } | null> {
  const d = await json(`https://api.stock.naver.com/stock/${naverCode}/basic`);
  if (!d || !d.stockName) return null;
  const infos = (Array.isArray(d.stockItemTotalInfos) ? d.stockItemTotalInfos : []) as Array<Record<string, unknown>>;
  const pick = (code: string) => infos.find((x) => x.code === code)?.value;
  const ov = await json(`https://api.stock.naver.com/stock/${naverCode}/integration`);
  return {
    aum: num(d.marketValueFullRaw),
    info: {
      base: null,
      issuer: str(d.stockNameEng),
      listed: null,
      fee: null,
      nav: null,
      premium: null,
      trackErr: null,
      summary: plain(ov?.corporateOverview),
      distTtm: num(pick("dividend")),
      distYield: num(pick("dividendYieldRatio")),
      distMonths: null,
      holdings: [],
      sectors: [],
    },
  };
}

/** 그 주 월요일. 국내 주봉(첫 거래일)과 Yahoo 주봉(월요일)을 같은 주로 맞춘다 */
function weekKey(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

const chg = (c: number[], back: number): number | null =>
  c.length > back && c[c.length - 1 - back] > 0 ? r2((c.at(-1)! / c[c.length - 1 - back] - 1) * 100) : null;

/** 국내 장중(평일 09:00~15:40 KST)에 돌리면 마지막 일봉이 장중가다 */
function krAsof(): string | null {
  const kst = new Date(Date.now() + 9 * 3600e3);
  const day = kst.getUTCDay();
  const hm = kst.getUTCHours() * 100 + kst.getUTCMinutes();
  if (day === 0 || day === 6 || hm < 900 || hm >= 1540) return null;
  return `${String(kst.getUTCHours()).padStart(2, "0")}:${String(kst.getUTCMinutes()).padStart(2, "0")} 장중`;
}

async function build(e: Entry, benchCache: Map<string, Candle[] | null>): Promise<Stock> {
  const kr = /^[0-9A-Z]{6}$/.test(e.code) && /\d/.test(e.code);
  const [daily, meta] = await Promise.all([
    stockCandles(e.code, "1d"),
    kr ? krInfo(e.code) : usInfo(e.naver ?? e.code),
  ]);
  if (!daily?.length) throw new Error("시세 없음");
  const weekly = toWeekly(daily);
  if (!benchCache.has(e.bench)) benchCache.set(e.bench, await indexCandles(e.bench, "1wk"));
  const bench = benchCache.get(e.bench) ?? null;

  const closes = daily.map((x) => x.c);
  const price = closes.at(-1)!;
  const year = closes.slice(-252);
  const hi = Math.max(...year);
  const lo = Math.min(...year);

  // 1년 성과 대 지수 (52주 전 = 100)
  const w = weekly.slice(-WEEKLY_KEEP);
  // 비교 지수는 그 주 값이 없으면(국내 월요일 아침이면 미국은 아직 새 주봉이 없다) 그 전 주 값을 쓴다
  const bweeks = (bench ?? []).map((b) => ({ k: weekKey(b.d), c: b.c })).sort((x, y) => (x.k < y.k ? -1 : 1));
  const bAt = (d: string): number | null => {
    const k = weekKey(d);
    let hit: number | null = null;
    for (const b of bweeks) {
      if (b.k > k) break;
      hit = b.c;
    }
    return hit;
  };
  const bmap = { get: (k: string) => bAt(k) };
  const last53 = w.slice(-53);
  const s0 = last53[0]?.c ?? null;
  const i0 = last53.length ? bmap.get(last53[0].d) : null;
  const perf = last53.map((x) => {
    const bi = bmap.get(x.d);
    return {
      d: x.d,
      s: s0 ? r2((x.c / s0) * 100) : null,
      i: i0 && bi ? r2((bi / i0) * 100) : null,
    };
  });
  const relAt = (weeks: number): number | null => {
    if (w.length <= weeks) return null;
    const a = w[w.length - 1 - weeks];
    const z = w.at(-1)!;
    const ba = bmap.get(a.d);
    const bz = bmap.get(z.d);
    if (!ba || !bz) return null;
    return r2((z.c / a.c - bz / ba) * 100);
  };

  const info: EtfInfo = {
    ...(meta?.info ?? {
      base: null, issuer: null, listed: null, fee: null, nav: null, premium: null, trackErr: null,
      summary: null, distTtm: null, distYield: null, distMonths: null, holdings: [], sectors: [],
    }),
    bench: e.bench,
    taxKind: kr ? (e.tax === "kr" ? "kr" : "other") : "us",
    benchName: BENCH_NAME[e.bench] ?? e.bench,
  };

  const warn: string[] = [];
  if (!meta) warn.push("ETF 정보 수집 실패");
  if (!bench) warn.push("비교 지수 수집 실패");

  return {
    sector: e.group,
    name: e.name,
    code: e.code,
    cur: kr ? "KRW" : "USD",
    fs: "ETF",
    kind: "etf",
    etf: info,
    snap: {
      price,
      date: daily.at(-1)!.d,
      asof: kr ? krAsof() : null,
      per: null,
      pbr: null,
      mcap: meta?.aum ?? null,
      roe: null,
      opm: null,
      debt_ratio: null,
      rev_yoy: null,
      op_yoy: null,
      rev_qoq: null,
      op_qoq: null,
      last_q: null,
      rev_q: null,
      op_q: null,
      chg_1w: chg(closes, 5),
      chg_1m: chg(closes, 21),
      chg_3m: chg(closes, 63),
      chg_1y: chg(closes, 252),
      deficit: false,
      hi52: hi,
      lo52: lo,
      pos52: hi > lo ? r2(((price - lo) / (hi - lo)) * 100) : null,
      from_hi: hi > 0 ? r2((price / hi - 1) * 100) : null,
      rel_1m: relAt(4),
      rel_3m: relAt(13),
      rel_1y: relAt(52),
      frgn_20: null,
      organ_20: null,
      hold_now: null,
      hold_chg_60: null,
      ocf_fy: null,
      fcf_fy: null,
      cash_conv: null,
      dps: info.distTtm,
      div_yield: info.distYield,
      next_earn: null,
    },
    signals: [],
    quarters: [],
    annual: [],
    weekly: w.map((x) => ({ d: x.d, c: x.c, per: null, pbr: null })),
    market: kr ? "국내 상장" : "미국 상장",
    perf,
    flows: [],
    flowSum: null,
    cfAnnual: [],
    cfYtd: null,
    div: null,
    disc: [],
    sched: null,
    warn,
  };
}

async function main() {
  const list = JSON.parse(readFileSync("data/etf-watchlist.json", "utf8")) as Entry[];
  const benchCache = new Map<string, Candle[] | null>();
  // 비교 지수를 먼저 받아 둔다(동시에 돌 때 같은 지수를 여러 번 받지 않게)
  for (const b of new Set(list.map((e) => e.bench))) benchCache.set(b, await indexCandles(b, "1wk"));
  const built: Array<Stock | null> = new Array(list.length).fill(null);
  const fails: Array<[string, string]> = [];
  // 116개를 하나씩 돌면 10분이 넘는다. 네 개씩 동시에, 묶음 사이에 쉰다(원천에 예의)
  for (let i = 0; i < list.length; i += 4) {
    await Promise.all(
      list.slice(i, i + 4).map(async (e, j) => {
        try {
          built[i + j] = await build(e, benchCache);
        } catch (err) {
          fails.push([e.name, err instanceof Error ? err.message : String(err)]);
        }
      }),
    );
    await new Promise((r) => setTimeout(r, 300));
  }
  const etfs = built.filter((x): x is Stock => !!x);
  console.log(`ETF ${etfs.length}개 수집 (실패 ${fails.length})`);
  for (const [n, why] of fails) console.log(`  실패 ${n}: ${why}`);
  if (!etfs.length) throw new Error("수집한 ETF가 없습니다. 기존 줄을 지우지 않고 끝낸다.");

  if (argv.includes("--dry-run")) {
    for (const s of etfs) {
      const n = s.snap;
      console.log(
        `  ${s.sector} / ${s.name} (${s.code}) ${n.price} 1주 ${n.chg_1w} 1년 ${n.chg_1y} 보수 ${s.etf?.fee ?? "-"} 분배 ${s.etf?.distYield ?? "-"}% 상위 ${s.etf?.holdings.length ?? 0}`,
      );
    }
    console.log("dry-run, 적재 안 함");
    return;
  }

  const { db } = await import("../src/db/index");
  const date =
    opt("date") ??
    rowsOf<{ d: string }>(await db.execute(sql`SELECT max(run_date)::text AS d FROM fin_run`))[0]?.d;
  if (!date) throw new Error("fin_run에 회차가 없습니다. 국내 회차가 먼저 있어야 한다.");
  const base = rowsOf<{ m: number | null }>(
    await db.execute(
      sql`SELECT max(ord) AS m FROM fin_stock WHERE run_date = ${date} AND coalesce(detail->>'kind', '') <> 'etf'`,
    ),
  )[0]?.m;
  if (base === null || base === undefined) throw new Error(`${date} 회차에 종목이 없습니다.`);

  const inserts = etfs.map(
    (s, i) => sql`
      INSERT INTO fin_stock (run_date, code, name, market, group_name, ord, snap, detail)
      VALUES (${date}, ${s.code}, ${s.name}, ${s.market}, ${s.sector}, ${base + 1 + i},
              ${JSON.stringify(toCard(s))}::jsonb, ${JSON.stringify(s)}::jsonb)`,
  );
  await db.batch([
    db.execute(sql`DELETE FROM fin_stock WHERE run_date = ${date} AND detail->>'kind' = 'etf'`),
    ...inserts.map((q) => db.execute(q)),
  ] as unknown as Parameters<typeof db.batch>[0]);
  console.log(`✓ ${date} 회차 ETF ${etfs.length}개 적재`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
