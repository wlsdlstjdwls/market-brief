"use client";

/**
 * 종목 브리핑 주간 화면의 위쪽 절반. 검색, 그룹, 시장, 정렬이 아래 전부(요약 숫자, 산점도,
 * 카드, 표)에 같이 걸린다 — 숫자끼리 서로 어긋나지 않게 한 묶음으로 둔다.
 *
 * 표는 연동 문서(stock-analysis `docs/market-brief-재무연동.md` 4.1)의 보기 3종이다:
 * 실적과 밸류 / 주가와 수급 / 현금흐름과 배당. 머리글을 누르면 그 열로 정렬한다.
 *
 * 상태는 이 컴포넌트 안에만 있다. 주소(searchParams)에 올리지 않는 이유는 뉴스 쪽과 같다 —
 * 서버가 그걸 읽으면 ISR 캐시가 죽는다.
 */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import Sparkline from "./Sparkline";
import Term from "../Term";
import {
  fmtChange,
  fmtDelta,
  fmtAmt,
  fmtFee,
  fmtInt,
  fmtMultiple,
  fmtPrice,
  fmtPriceNum,
  fmtRatio,
  isUsd,
  toneOf,
} from "../../lib/stock-format";
import { PER_DISTORTED, type StockCard } from "../../lib/stocks";

export type ExplorerItem = StockCard;

type NumKey = {
  [K in keyof StockCard]-?: Exclude<StockCard[K], undefined> extends number | null ? K : never;
}[keyof StockCard];

type SortKey = "order" | NumKey;

const SORTS: Array<[SortKey, string]> = [
  ["order", "그룹순"],
  ["chg3m", "3개월 등락"],
  ["chg1y", "1년 등락"],
  ["opYoy", "영업이익 YoY"],
  ["opm", "영업이익률"],
  ["mcap", "시가총액"],
  ["pos52", "52주 위치"],
  ["frgn20", "외국인 20일"],
];

/** ETF 목록 정렬. 실적, 수급 열이 없다 */
const ETF_SORTS: Array<[SortKey, string]> = [
  ["order", "그룹순"],
  ["chg1w", "1주 수익률"],
  ["chg1m", "1개월 수익률"],
  ["chg3m", "3개월 수익률"],
  ["chg1y", "1년 수익률"],
  ["mcap", "규모"],
  ["etfYield", "분배수익률"],
  ["pos52", "52주 위치"],
];

/**
 * 목록 구분 (2026-11-30 ETF 추가). 통화가 다르면 섞지 않고(시총, 금액 정렬이 깨진다), 종목과 ETF도 섞지 않는다
 * (ETF에는 실적, PER이 없어 산점도와 표가 비어 버린다).
 */
type Region = "KRW" | "USD" | "ETF_KRW" | "ETF_USD";
const REGIONS: Array<[Region, string]> = [
  ["KRW", "국내"],
  ["USD", "해외"],
  ["ETF_KRW", "국내 ETF"],
  ["ETF_USD", "미국 ETF"],
];
const regionOf = (i: StockCard): Region =>
  `${i.kind === "etf" ? "ETF_" : ""}${isUsd(i.cur) ? "USD" : "KRW"}` as Region;

/** 검색 비교용. 대소문자, 띄어쓰기를 무시한다(`ls electric`으로 LS ELECTRIC을 찾게) */
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

/** PER 왜곡(이익이 0 근처) 또는 적자면 PER 정렬에서 맨 뒤로 보낸다 */
const perBad = (s: StockCard) => s.deficit || s.per === null || s.per >= PER_DISTORTED;

/** 정렬 값. 값이 없거나 왜곡이면 null — 방향과 무관하게 늘 뒤로 간다 */
function sortVal(s: StockCard, k: NumKey): number | null {
  if (k === "per" && perBad(s)) return null;
  return (s[k] as number | null | undefined) ?? null;
}

function sortCards(list: StockCard[], key: SortKey, dir: 1 | -1): StockCard[] {
  if (key === "order") return list; // 원본 순서 = 그룹순
  return [...list].sort((a, b) => {
    const x = sortVal(a, key);
    const y = sortVal(b, key);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (x - y) * dir;
  });
}

/** `2026Q3` → `3분기` */
const qLabel = (q: string) => `${q.slice(-1)}분기`;

/** 신호 문장을 카드용 짧은 꼬리표로. 못 줄이면 버린다 — 카드가 문장으로 덮이면 안 된다 */
function tagOf(signal: string): string | null {
  if (signal.includes("흑자전환")) return "흑자전환";
  if (signal.includes("적자전환")) return "적자전환";
  const streak = signal.match(/매출.*?(\d+)개 분기 연속 증가/);
  if (streak) return `매출 ${streak[1]}분기 연속 증가`;
  if (/영업이익률.*연속 개선/.test(signal)) return "이익률 개선 중";
  if (/영업이익률.*연속 (하락|악화)/.test(signal)) return "이익률 하락 중";
  return null;
}

type View = "card" | "fin" | "flow" | "cash" | "etf";

const VIEWS: Array<[View, string]> = [
  ["card", "카드"],
  ["fin", "실적, 밸류"],
  ["flow", "주가, 수급"],
  ["cash", "현금흐름, 배당"],
];

const ETF_VIEWS: Array<[View, string]> = [
  ["card", "카드"],
  ["etf", "표"],
];

export default function StockExplorer({
  items: all,
  sectors: allSectors,
}: {
  items: StockCard[];
  sectors: string[];
}) {
  const [q, setQ] = useState("");
  const [sector, setSector] = useState<string | null>(null);
  const [market, setMarket] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>("order");
  // 큰 값부터가 기본. 머리글을 한 번 더 누르면 뒤집힌다
  const [dir, setDir] = useState<1 | -1>(-1);
  const [view, setView] = useState<View>("card");
  /**
   * 국내 / 해외 (2026-11-23 해외 종목 추가). 통화가 달라 한 목록에서 시총, 금액을 같이 정렬하거나
   * 요약 숫자를 섞으면 안 된다. 그래서 필터가 아니라 목록 자체를 가른다. 기본은 국내다.
   */
  const regions = useMemo(
    () => REGIONS.filter(([r]) => all.some((i) => regionOf(i) === r)),
    [all],
  );
  const [region, setRegion] = useState<Region>(regions[0]?.[0] ?? "KRW");
  const items = useMemo(() => all.filter((i) => regionOf(i) === region), [all, region]);
  const etf = region.startsWith("ETF");
  const sectors = useMemo(
    () => allSectors.filter((sec) => items.some((i) => i.sector === sec)),
    [allSectors, items],
  );
  const usd = region.endsWith("USD");

  const markets = useMemo(
    () => [...new Set(items.map((i) => i.market).filter((m): m is string => !!m))],
    [items],
  );

  const shown = useMemo(() => {
    const nq = norm(q);
    const hit = items.filter(
      (s) =>
        (!sector || s.sector === sector) &&
        (!market || s.market === market) &&
        (!nq ||
          norm(s.name).includes(nq) ||
          s.code.includes(nq) ||
          norm(s.sector).includes(nq)),
    );
    return sortCards(hit, sort, dir);
  }, [items, q, sector, market, sort, dir]);

  const onSort = (k: NumKey) => {
    if (sort === k) setDir(dir === -1 ? 1 : -1);
    else {
      setSort(k);
      setDir(-1);
    }
  };

  const reset = () => {
    setQ("");
    setSector(null);
    setMarket(null);
  };

  return (
    <div className="stx">
      {/* 필터는 한 줄, 그 아래 전부에 걸린다 */}
      {regions.length > 1 ? (
        <div className="stx-view stx-region" role="group" aria-label="국내, 해외, ETF">
          {regions.map(([r, label]) => (
            <button
              key={r}
              type="button"
              aria-pressed={region === r}
              onClick={() => {
                // 그룹, 시장은 지역마다 다르다. 넘어가면 풀어 준다
                setRegion(r);
                setSector(null);
                setMarket(null);
                // 정렬, 보기도 종목과 ETF가 서로 다르다. 넘어가면 기본으로
                setSort("order");
                setView("card");
              }}
            >
              {label} <em>{all.filter((i) => regionOf(i) === r).length}</em>
            </button>
          ))}
        </div>
      ) : null}
      <div className="stx-bar" role="search">
        <input
          className="stx-search"
          type="search"
          placeholder={etf ? "ETF 이름, 코드, 그룹 검색" : "종목명, 코드, 그룹 검색"}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="종목 검색"
        />
        {/* 그룹, 시장, 정렬. 칩 줄이 두세 줄로 쌓여 첫 화면을 먹던 것을 드롭다운 셋으로 접었다
            (2026-11-19 사용자 지시). 고른 값이 "전체"가 아니면 단추를 채워 걸려 있다는 걸 보인다 */}
        <div className="stx-selects">
          <Dropdown
            id="group"
            label="그룹"
            value={sector ?? ""}
            options={[
              { value: "", label: "전체", count: items.length },
              ...sectors.map((s) => ({
                value: s,
                label: s,
                count: items.filter((i) => i.sector === s).length,
              })),
            ]}
            onChange={(v) => setSector(v || null)}
          />
          {markets.length > 1 ? (
            <Dropdown
              id="market"
              label="시장"
              value={market ?? ""}
              options={[
                { value: "", label: "전체", count: items.length },
                ...markets.map((m) => ({
                  value: m,
                  label: m,
                  count: items.filter((i) => i.market === m).length,
                })),
              ]}
              onChange={(v) => setMarket(v || null)}
            />
          ) : null}
          <Dropdown
            id="sort"
            label="정렬"
            value={sort}
            // 기본값이라 채우지 않는다. 정렬은 걸러 내는 게 아니다
            neutral
            // 해외 종목에는 외국인 수급이 없다
            options={(etf ? ETF_SORTS : SORTS)
              .filter(([k]) => !(usd && k === "frgn20"))
              .map(([k, label]) => ({ value: k, label }))}
            // 표 머리글로 고른 정렬은 목록에 없다
            fallback="표 머리글 기준"
            onChange={(k) => {
              setSort(k as SortKey);
              setDir(-1);
            }}
          />
        </div>
      </div>

      {shown.length ? (
        <>
          {/* 검색 중에는 "이번 주 ETF"를 숨긴다(2026-11-30 사용자 지시). 찾는 ETF 목록이 바로 보여야 한다 */}
          {etf ? (q.trim() ? null : <EtfWeek items={shown} />) : <Scatter items={shown} />}

          <div className="stx-head" id="stx-list">
            <h2>
              {etf ? "ETF" : "종목"} <em>{shown.length}</em>
            </h2>
            <div className="stx-view" role="group" aria-label="보기">
              {(etf ? ETF_VIEWS : VIEWS).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {view === "card" ? (
            etf ? <EtfCards items={shown} /> : <Cards items={shown} />
          ) : (
            <Table items={shown} view={view} sort={sort} dir={dir} onSort={onSort} usd={usd} />
          )}
        </>
      ) : (
        <p className="stx-empty">
          조건에 맞는 종목이 없습니다.{" "}
          <button type="button" onClick={reset}>
            검색 지우기
          </button>
        </p>
      )}
    </div>
  );
}

/* ---------- 드롭다운 (그룹, 시장, 정렬) ---------- */

type Opt = { value: string; label: string; count?: number };

/**
 * 고르기 단추. 브라우저 기본 `<select>`는 펼친 목록에 디자인을 입힐 수 없어(운영체제가 그린다)
 * 직접 그린다(2026-11-19 사용자 지적). 접근성은 listbox 패턴을 따른다 —
 * 위아래 화살표로 옮기고 Enter, Space로 고르고 Esc, 바깥 누르기, Tab으로 닫는다.
 *
 * `value`가 목록에 없으면 `fallback`을 적는다(표 머리글로 고른 정렬). 첫 항목("전체")이 아닌 값이
 * 걸려 있으면 단추를 채운다 — 필터가 걸린 채라는 걸 한눈에 보이게. `neutral`이면 채우지 않는다.
 */
function Dropdown({
  id,
  label,
  value,
  options,
  onChange,
  fallback,
  neutral = false,
}: {
  id: string;
  label: string;
  value: string;
  options: Opt[];
  onChange: (v: string) => void;
  fallback?: string;
  neutral?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const idx = options.findIndex((o) => o.value === value);
  const current = idx >= 0 ? options[idx].label : (fallback ?? "");
  const filtered = !neutral && idx > 0;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    list.current?.focus();
    // 고른 항목이 보이게
    list.current?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const show = () => {
    setActive(Math.max(0, idx));
    setOpen(true);
  };
  const pick = (i: number) => {
    onChange(options[i].value);
    setOpen(false);
    btn.current?.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") setActive((a) => Math.min(options.length - 1, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(options.length - 1);
    else if (e.key === "Enter" || e.key === " ") pick(active);
    else if (e.key === "Escape") {
      setOpen(false);
      btn.current?.focus();
    } else if (e.key === "Tab") setOpen(false);
    else return;
    if (e.key !== "Tab") e.preventDefault();
  };

  return (
    <div className={`stx-dd${filtered ? " is-filtered" : ""}`} ref={wrap}>
      <button
        ref={btn}
        type="button"
        className="stx-dd-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${current}`}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show();
          }
        }}
      >
        <span className="stx-dd-label">{label}</span>
        <span className="stx-dd-value">{current}</span>
        <svg className="stx-dd-caret" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>
      {open ? (
        <ul
          ref={list}
          className="stx-dd-list"
          role="listbox"
          tabIndex={-1}
          aria-label={label}
          aria-activedescendant={`stx-dd-${id}-${active}`}
          onKeyDown={onKey}
        >
          {options.map((o, i) => (
            <li
              key={o.value || "_all"}
              id={`stx-dd-${id}-${i}`}
              role="option"
              aria-selected={o.value === value}
              className={i === active ? "is-active" : undefined}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(i)}
            >
              <span>
                {o.label}
                {o.count !== undefined ? <em>{o.count}</em> : null}
              </span>
              {o.value === value ? (
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <path d="M2 6.5 5 9.5 10 3" fill="none" stroke="currentColor" strokeWidth="1.8" />
                </svg>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/* ---------- 요약 숫자 ---------- */


/* ---------- 실적과 주가 산점도 ---------- */

/**
 * 가로 = 영업이익 YoY, 세로 = 3개월 주가 등락.
 * 영업이익 YoY는 -80%부터 +2,700%까지 퍼져 있어 선형 축이면 거의 다 왼쪽 끝에 몰린다.
 * 그래서 부호를 지킨 로그(symlog)로 편다. 축 눈금에 실제 값을 적어 둔다.
 */
const symlog = (v: number) => Math.sign(v) * Math.log10(1 + Math.abs(v) / 10);
const X_TICKS = [-50, 0, 50, 200, 1000];

function Scatter({ items }: { items: ExplorerItem[] }) {
  const pts = items.filter((s) => s.opYoy !== null && s.chg3m !== null);
  const [hover, setHover] = useState<ExplorerItem | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  if (pts.length < 2) return null;

  const W = 720;
  const H = 360;
  const M = { l: 44, r: 16, t: 26, b: 34 };

  const xs = pts.map((p) => symlog(p.opYoy!));
  const xLo = Math.min(symlog(-50), ...xs);
  const xHi = Math.max(symlog(1000), ...xs);
  const ys = pts.map((p) => p.chg3m!);
  // 눈금은 10% 단위로 값을 덮게, 판은 그보다 15% 넓게 — 위아래 빈 띠에 사분면 이름이 앉는다
  const yMax = Math.ceil(Math.max(20, ...ys.map(Math.abs)) / 10) * 10;
  const yAbs = yMax * 1.18;
  // 좌표를 소수 한 자리로 자른다. 서버와 브라우저의 log10 끝자리가 달라 hydration 경고가 났다
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const x = (v: number) => r1(M.l + ((symlog(v) - xLo) / (xHi - xLo)) * (W - M.l - M.r));
  const y = (v: number) => r1(M.t + ((yAbs - v) / (yAbs * 2)) * (H - M.t - M.b));
  const yStep = yMax <= 40 ? 10 : yMax <= 100 ? 25 : 50;
  const yTicks: number[] = [];
  for (let t = -Math.floor(yMax / yStep) * yStep; t <= yMax; t += yStep) yTicks.push(t);
  /*
   * 이름표. 종목이 적으면 다 달고, 많으면 바깥쪽(눈에 띄는) 점부터 단다.
   * 놓을 자리(오른쪽 위, 왼쪽 위, 오른쪽 아래, 왼쪽 아래)를 차례로 대 보고 이미 놓인 이름표나
   * 판 밖과 겹치면 그 점은 이름 없이 둔다 — 마우스를 올리면 툴팁으로 나온다.
   */
  const budget = pts.length <= 10 ? pts.length : 8;
  const order = [...pts].sort(
    (a, b) =>
      Math.abs(b.chg3m!) / yMax + Math.abs(symlog(b.opYoy!)) -
      (Math.abs(a.chg3m!) / yMax + Math.abs(symlog(a.opYoy!))),
  );
  // 사분면 이름 자리도 미리 막아 둔다. 이름표가 그 위에 얹히면 둘 다 안 읽힌다
  const quadW = 10 * 11;
  const boxes: Array<[number, number, number, number]> = [
    [W - M.r - 4 - quadW, y(yAbs), W - M.r, y(yAbs) + 18],
    [W - M.r - 4 - quadW, y(-yAbs) - 18, W - M.r, y(-yAbs)],
    [x(0) - 6 - quadW, y(yAbs), x(0), y(yAbs) + 18],
    [x(0) - 6 - quadW, y(-yAbs) - 18, x(0), y(-yAbs)],
  ];
  const labels = new Map<string, { x: number; y: number; anchor: "start" | "end" }>();
  for (const p of order) {
    if (labels.size >= budget) break;
    const cx = x(p.opYoy!);
    const cy = y(p.chg3m!);
    const w = p.name.length * 11 + 4;
    const h = 14;
    const tries: Array<[number, number, "start" | "end"]> = [
      [cx + 8, cy - 6, "start"],
      [cx - 8, cy - 6, "end"],
      [cx + 8, cy + 16, "start"],
      [cx - 8, cy + 16, "end"],
    ];
    for (const [tx, ty, anchor] of tries) {
      const x0 = anchor === "start" ? tx : tx - w;
      const box: [number, number, number, number] = [x0, ty - h + 3, x0 + w, ty + 3];
      const inside = box[0] >= M.l && box[2] <= W - M.r && box[1] >= M.t && box[3] <= H - M.b;
      const clash = boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
      if (inside && !clash) {
        boxes.push(box);
        labels.set(p.code, { x: tx, y: ty, anchor });
        break;
      }
    }
  }

  return (
    <figure className="stx-fig" id="stx-scatter">
      <figcaption>
        <h2>실적과 주가</h2>
      </figcaption>
      <div className="stx-fig-body">
      <div className="stx-plot" ref={wrap}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="영업이익 YoY와 3개월 주가 등락 산점도">
          {/* 사분면 바탕 글자. 데이터보다 흐리게 */}
          <text className="stx-quad" x={W - M.r - 4} y={y(yAbs) + 14} textAnchor="end">실적 증가, 주가 상승</text>
          <text className="stx-quad" x={W - M.r - 4} y={y(-yAbs) - 6} textAnchor="end">실적 증가, 주가 하락</text>
          <text className="stx-quad" x={x(0) - 6} y={y(yAbs) + 14} textAnchor="end">실적 감소, 주가 상승</text>
          <text className="stx-quad" x={x(0) - 6} y={y(-yAbs) - 6} textAnchor="end">실적 감소, 주가 하락</text>

          {yTicks.map((t) => (
            <g key={`y${t}`}>
              <line className={t === 0 ? "stx-axis0" : "stx-grid"} x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} />
              <text className="stx-tick" x={M.l - 6} y={y(t) + 4} textAnchor="end">
                {t > 0 ? `+${t}` : t}%
              </text>
            </g>
          ))}
          {X_TICKS.map((t) => (
            <g key={`x${t}`}>
              <line className={t === 0 ? "stx-axis0" : "stx-grid"} y1={M.t} y2={H - M.b} x1={x(t)} x2={x(t)} />
              <text className="stx-tick" x={x(t)} y={H - M.b + 16} textAnchor="middle">
                {t > 0 ? `+${fmtInt(t)}` : t}%
              </text>
            </g>
          ))}
          <text className="stx-axis-title" x={W - M.r} y={H - 2} textAnchor="end">
            영업이익 YoY
          </text>
          <text className="stx-axis-title" x={4} y={12}>
            3개월 주가
          </text>

          {pts.map((p, i) => {
            const cx = x(p.opYoy!);
            const cy = y(p.chg3m!);
            const on = hover?.code === p.code;
            return (
              <Link
                key={p.code}
                href={`/stocks/${p.code}`}
                scroll={false}
                onMouseEnter={() => setHover(p)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(p)}
                onBlur={() => setHover(null)}
                aria-label={`${p.name}, 영업이익 YoY ${fmtChange(p.opYoy)}, 3개월 ${fmtChange(p.chg3m)}`}
              >
                {/* 맞히기 쉬운 투명 원. 휴대폰에서 그림이 절반 크기로 줄어 r=13이면 손가락으로 못 맞혔다 */}
                <circle cx={cx} cy={cy} r={22} fill="transparent" />
                <circle
                  className={`stx-dot stx-dot--${p.chg3m! >= 0 ? "up" : "down"}${on ? " is-on" : ""}`}
                  cx={cx}
                  cy={cy}
                  r={on ? 6.5 : 5}
                  style={{ animationDelay: `${Math.min(i * 25, 900)}ms` }}
                />
                {labels.has(p.code) ? (
                  <text
                    className="stx-dot-label"
                    x={labels.get(p.code)!.x}
                    y={labels.get(p.code)!.y}
                    textAnchor={labels.get(p.code)!.anchor}
                  >
                    {p.name}
                  </text>
                ) : null}
              </Link>
            );
          })}
        </svg>
        {hover ? (
          <div
            className="stx-tip"
            style={{
              left: `${(x(hover.opYoy!) / W) * 100}%`,
              top: `${(y(hover.chg3m!) / H) * 100}%`,
            }}
          >
            <strong>{hover.name}</strong>
            <span>
              영업이익 YoY <b className={`stk-${toneOf(hover.opYoy)}`}>{fmtChange(hover.opYoy)}</b>
            </span>
            <span>
              3개월 주가 <b className={`stk-${toneOf(hover.chg3m)}`}>{fmtChange(hover.chg3m)}</b>
            </span>
            <span className="stx-tip-faint">{hover.sector}</span>
          </div>
        ) : null}
      </div>
      <Quadrants pts={pts} hover={hover?.code ?? null} onHover={setHover} />
      </div>
    </figure>
  );
}

/**
 * 산점도 옆 사분면 매트릭스 (2026-11-24, 사분면 시안 Q1 + 배치 시안 L2).
 * 산점도와 같은 방향(오른쪽 = 실적 증가, 위 = 주가 상승)으로 네 칸을 놓고, 칸마다 종목 수와
 * 종목 칩(3개월 등락)을 **전부** 보여 준다. 예전 "외 N" 접기는 없앴다 — 넘치면 칸 안에서 스크롤한다.
 * 종목이 가장 많은 칸은 머스터드 테두리로 짚는다.
 * 칩과 산점도의 점은 서로 이어져 있다: 칩에 올리면 점이 커지고 툴팁이 뜨고, 점에 올리면 칩이 검게 뒤집힌다.
 */
const QUADS: Array<{ key: string; label: string; test: (s: ExplorerItem) => boolean }> = [
  { key: "du", label: "실적 감소, 주가 상승", test: (s) => s.opYoy! < 0 && s.chg3m! >= 0 },
  { key: "uu", label: "실적 증가, 주가 상승", test: (s) => s.opYoy! >= 0 && s.chg3m! >= 0 },
  { key: "dd", label: "실적 감소, 주가 하락", test: (s) => s.opYoy! < 0 && s.chg3m! < 0 },
  { key: "ud", label: "실적 증가, 주가 하락", test: (s) => s.opYoy! >= 0 && s.chg3m! < 0 },
];

function Quadrants({
  pts,
  hover,
  onHover,
}: {
  pts: ExplorerItem[];
  /** 산점도에서 마우스가 올라간 종목 코드. 그 칩을 뒤집는다 */
  hover: string | null;
  onHover: (s: ExplorerItem | null) => void;
}) {
  const lists = QUADS.map((q) => pts.filter(q.test).sort((a, b) => b.chg3m! - a.chg3m!));
  const most = Math.max(...lists.map((l) => l.length));
  const tile = (i: number) => {
    const q = QUADS[i];
    const list = lists[i];
    return (
      <div key={q.key} className={`stx-qx-tile${list.length && list.length === most ? " is-most" : ""}`}>
        <p className="stx-qx-head">
          <b>{list.length}</b>
          {q.label}
        </p>
        <div className="stx-qx-chips">
          {list.length ? (
            list.map((s) => (
              <Link
                key={s.code}
                href={`/stocks/${s.code}`}
                scroll={false}
                className={`stx-qx-chip${hover === s.code ? " is-hot" : ""}`}
                onMouseEnter={() => onHover(s)}
                onMouseLeave={() => onHover(null)}
                onFocus={() => onHover(s)}
                onBlur={() => onHover(null)}
              >
                {s.name}
                <span className={`stk-${toneOf(s.chg3m)}`}>{fmtChange(s.chg3m)}</span>
              </Link>
            ))
          ) : (
            <span className="stx-tip-faint">없음</span>
          )}
        </div>
      </div>
    );
  };
  return (
    // 축 글자는 두지 않는다. 칸 제목이 "실적 증가, 주가 상승"처럼 방향을 말하고, 세로 축 글자는 좁은 칸에서 거꾸로 읽혔다
    <div className="stx-qx" aria-label="사분면별 종목">
      {tile(0)}
      {tile(1)}
      {tile(2)}
      {tile(3)}
    </div>
  );
}

/* ---------- 카드 ---------- */

function Cards({ items }: { items: ExplorerItem[] }) {
  return (
    <ul className="stx-cards">
      {items.map((s) => {
        const tags = [...new Set(s.signals.map(tagOf).filter((t): t is string => !!t))].slice(0, 2);
        // 잠정실적이 나왔는데 숫자는 아직 이전 분기다. 카드 숫자를 오해하지 않게 맨 앞에 단다
        const pending = s.pending
          ? `${qLabel(s.pending.quarter)} ${isUsd(s.cur) ? "실적" : "잠정실적"} 미반영`
          : null;
        // 평일 새 공시로 이 종목만 다시 수집했다. 다른 종목보다 숫자 기준일이 새롭다
        const patched = s.patched ? `${s.patched.on.slice(5).replace("-", ".")} 공시 반영` : null;
        return (
          <li key={s.code}>
            <Link href={`/stocks/${s.code}`} scroll={false} className="stx-card">
              <span className="stx-card-sector">{s.sector}</span>
              <span className="stx-card-name">{s.name}</span>
              <span className="stx-card-price">
                <b>
                  {isUsd(s.cur) ? fmtPrice(s.price, s.cur) : fmtInt(s.price)}
                  {s.asof ? <i className="stx-asof">{s.asof}</i> : null}
                </b>
                <span className={`stk-${toneOf(s.chg3m)}`}>3개월 {fmtChange(s.chg3m)}</span>
              </span>
              <Sparkline values={s.spark} />
              <span className="stx-card-facts">
                <span>
                  영업이익 YoY
                  <b className={`stk-${toneOf(s.opYoy)}`}>{fmtChange(s.opYoy)}</b>
                </span>
                <span>
                  영업이익률
                  <b>{fmtRatio(s.opm)}</b>
                </span>
                <span>
                  PER
                  <b>{s.deficit ? "적자" : fmtMultiple(s.per)}</b>
                </span>
              </span>
              {tags.length || pending || patched ? (
                <span className="stx-card-tags">
                  {patched ? (
                    <span className="is-patched" title={s.patched!.titles.join(", ")}>
                      {patched}
                    </span>
                  ) : null}
                  {pending ? <span className="is-pending">{pending}</span> : null}
                  {tags.map((t) => (
                    <span key={t}>{t}</span>
                  ))}
                </span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- ETF 카드, 이번 주 리포트 (2026-11-30) ---------- */

function EtfCards({ items }: { items: ExplorerItem[] }) {
  return (
    <ul className="stx-cards">
      {items.map((s) => (
        <li key={s.code}>
          <Link href={`/stocks/${s.code}`} scroll={false} className="stx-card">
            <span className="stx-card-sector">{s.sector}</span>
            <span className="stx-card-name">{s.name}</span>
            <span className="stx-card-price">
              <b>
                {isUsd(s.cur) ? fmtPrice(s.price, s.cur) : fmtInt(s.price)}
                {s.asof ? <i className="stx-asof">{s.asof}</i> : null}
              </b>
              <span className={`stk-${toneOf(s.chg1w)}`}>1주 {fmtChange(s.chg1w)}</span>
            </span>
            <Sparkline values={s.spark} />
            <span className="stx-card-facts">
              <span>
                1년
                <b className={`stk-${toneOf(s.chg1y)}`}>{fmtChange(s.chg1y)}</b>
              </span>
              <span>
                분배수익률
                <b>{fmtRatio(s.etfYield)}</b>
              </span>
              {isUsd(s.cur) ? (
                <span>
                  규모
                  <b>{fmtAmt(s.mcap, s.cur)}</b>
                </span>
              ) : (
                <span>
                  총보수
                  <b>{fmtFee(s.etfFee)}</b>
                </span>
              )}
            </span>
            {s.etfBase ? (
              <span className="stx-card-tags">
                <span>{s.etfBase}</span>
              </span>
            ) : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * 이번 주 ETF (2026-11-30. 같은 날 "너무 길다", "설명 글이 눈에 안 들어오고 안 예쁘다"를 세 번 들었다).
 * **글로 된 설명을 싣지 않는다. 막대만 둔다.** 높이는 막대 다섯 줄로 고정이다.
 * - 머리: 제목 + 작은 숫자(오른 개수) + `ETF별 / 그룹별` 전환
 * - ETF별: 많이 오른 순 5 / 적게 오르거나 내린 순 5 두 칸 (휴대폰은 위아래 3개씩)
 * - 그룹별: 그룹 평균을 같은 막대로, 두 칸에 나눠서
 * - 전체 순위: 펼치면 두 칸에 전부(상자 안 스크롤 없음). 다시 누르면 접힌다
 * 이름은 칸이 허락하는 만큼 다 쓰고, 그래도 넘칠 때만 말줄임 + 마우스를 올리면 전체 이름(title).
 */
const WEEK_EDGE = 5;

type Bar = { key: string; name: string; v: number; href?: string };

function WeekBars({ list, max, label }: { list: Bar[]; max: number; label: string }) {
  return (
    <ol className="etf-week-bars" aria-label={label}>
      {list.map((p) => {
        const body = (
          <>
            <span className="etf-week-name">{p.name}</span>
            <span className="etf-week-track">
              <span
                className={`etf-week-bar etf-week-bar--${p.v >= 0 ? "up" : "down"}`}
                style={{ width: `${(Math.abs(p.v) / max) * 50}%` }}
              />
            </span>
            <span className={`etf-week-val stk-${toneOf(p.v)}`}>{fmtChange(p.v)}</span>
          </>
        );
        return (
          <li key={p.key} title={`${p.name} ${fmtChange(p.v)}`}>
            {p.href ? (
              <Link href={p.href} scroll={false}>
                {body}
              </Link>
            ) : (
              <span className="etf-week-row">{body}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function EtfWeek({ items }: { items: ExplorerItem[] }) {
  const [mode, setMode] = useState<"etf" | "group">("etf");
  const [all, setAll] = useState(false);
  const pts = items
    .filter((s) => s.chg1w !== null && s.chg1w !== undefined)
    .sort((a, b) => b.chg1w! - a.chg1w!);
  if (!pts.length) return null;
  const bars: Bar[] = pts.map((p) => ({ key: p.code, name: p.name, v: p.chg1w!, href: `/stocks/${p.code}` }));
  const groups: Bar[] = [...new Set(pts.map((p) => p.sector))]
    .map((g) => {
      const l = pts.filter((p) => p.sector === g);
      return { key: g, name: g, v: l.reduce((a, p) => a + p.chg1w!, 0) / l.length };
    })
    .sort((a, b) => b.v - a.v);
  const list = mode === "etf" ? bars : groups;
  const max = Math.max(1, ...list.map((p) => Math.abs(p.v)));
  const up = pts.filter((p) => p.chg1w! > 0).length;

  // ETF별은 위 5 / 아래 5, 그룹별은 순서대로 반씩 두 칸
  const split = list.length > WEEK_EDGE * 2;
  let left: Bar[];
  let right: Bar[];
  if (mode === "etf") {
    left = split ? list.slice(0, WEEK_EDGE) : list.slice(0, Math.ceil(list.length / 2));
    right = split ? list.slice(-WEEK_EDGE).reverse() : list.slice(Math.ceil(list.length / 2));
  } else {
    const half = Math.ceil(list.length / 2);
    left = list.slice(0, half);
    right = list.slice(half);
  }

  return (
    <figure className="stx-fig etf-week" id="stx-scatter">
      <figcaption className="etf-week-head">
        <h2>이번 주 ETF</h2>
        <span className="etf-week-count">
          1주 상승 <b>{up}</b>/{pts.length}
        </span>
        <div className="stx-view etf-week-mode" role="group" aria-label="보기">
          <button type="button" aria-pressed={mode === "etf"} onClick={() => setMode("etf")}>
            ETF별
          </button>
          <button type="button" aria-pressed={mode === "group"} onClick={() => setMode("group")}>
            그룹별
          </button>
        </div>
      </figcaption>

      {all && mode === "etf" ? (
        // 펼치면 상자 안 스크롤 없이 전부 보인다("누르면 영역도 높여야지", 같은 날). 순위 순서대로 왼쪽 칸 위에서 아래, 이어서 오른쪽 칸
        <div className="etf-week-cols etf-week-all">
          <WeekBars list={bars.slice(0, Math.ceil(bars.length / 2))} max={max} label="1주 수익률 전체 순위" />
          <WeekBars list={bars.slice(Math.ceil(bars.length / 2))} max={max} label="1주 수익률 전체 순위 (이어서)" />
        </div>
      ) : (
        <div className={`etf-week-cols${mode === "etf" ? " is-etf" : ""}`}>
          <WeekBars list={left} max={max} label={mode === "etf" ? "1주 수익률 상위" : "그룹 평균 1주 수익률"} />
          {right.length ? (
            <WeekBars list={right} max={max} label={mode === "etf" ? "1주 수익률 하위" : "그룹 평균 1주 수익률 (이어서)"} />
          ) : null}
        </div>
      )}

      {mode === "etf" && split ? (
        <button type="button" className="etf-week-more" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "접기" : `전체 ${pts.length}개 순위`}
        </button>
      ) : null}
    </figure>
  );
}

/* ---------- 표 3종 ---------- */

type Col = {
  /** 머리글. 용어 설명(`Term`)의 열쇠이기도 하다 */
  label: string;
  /** 정렬 열쇠. 없으면 정렬하지 않는 열 */
  key?: NumKey;
  cell: (s: StockCard) => React.ReactNode;
  /** 증감 색을 칠할 값 */
  tone?: (s: StockCard) => number | null;
  /** 숫자가 아닌 열(왼쪽 정렬) */
  text?: boolean;
};


const COLS: Record<Exclude<View, "card">, Col[]> = {
  fin: [
    { label: "시장", cell: (s) => s.market ?? "-", text: true },
    { label: "시총", key: "mcap", cell: (s) => fmtAmt(s.mcap, s.cur) },
    { label: "분기 매출", key: "revQ", cell: (s) => fmtAmt(s.revQ, s.cur) },
    { label: "분기 영업이익", key: "opQ", cell: (s) => fmtAmt(s.opQ, s.cur), tone: (s) => (s.opQ !== null && s.opQ < 0 ? -1 : null) },
    { label: "영업이익률", key: "opm", cell: (s) => fmtRatio(s.opm) },
    { label: "매출 YoY", key: "revYoy", cell: (s) => fmtChange(s.revYoy), tone: (s) => s.revYoy },
    { label: "영업이익 YoY", key: "opYoy", cell: (s) => fmtChange(s.opYoy), tone: (s) => s.opYoy },
    {
      label: "PER",
      key: "per",
      // 왜곡값은 흐리게, 적자는 글자로
      cell: (s) =>
        s.deficit ? "적자" : s.per !== null && s.per >= PER_DISTORTED ? <span className="faint">{fmtMultiple(s.per)}</span> : fmtMultiple(s.per),
    },
    { label: "PBR", key: "pbr", cell: (s) => fmtMultiple(s.pbr, 2) },
    { label: "ROE", key: "roe", cell: (s) => fmtRatio(s.roe) },
    {
      label: "분기",
      // 잠정실적이 나왔는데 반영 전이면 표시한다(그 행 숫자가 한 분기 늦다)
      cell: (s) =>
        s.pending ? (
          <span className="is-pending" title={`${s.pending.d} 잠정실적 공시, 분기보고서 제출 후 반영`}>
            {s.lastQ} *
          </span>
        ) : (
          (s.lastQ ?? "-")
        ),
      text: true,
    },
  ],
  flow: [
    { label: "주가", key: "price", cell: (s) => fmtPriceNum(s.price, s.cur) },
    { label: "1개월", key: "chg1m", cell: (s) => fmtChange(s.chg1m), tone: (s) => s.chg1m },
    { label: "3개월", key: "chg3m", cell: (s) => fmtChange(s.chg3m), tone: (s) => s.chg3m },
    { label: "지수 대비 3개월", key: "rel3m", cell: (s) => fmtDelta(s.rel3m, "%p"), tone: (s) => s.rel3m },
    { label: "52주 위치", key: "pos52", cell: (s) => <Pos52 v={s.pos52} /> },
    { label: "고가 대비", key: "fromHi", cell: (s) => fmtChange(s.fromHi), tone: (s) => s.fromHi },
    { label: "외국인 20일", key: "frgn20", cell: (s) => fmtAmt(s.frgn20, s.cur), tone: (s) => s.frgn20 },
    { label: "기관 20일", key: "organ20", cell: (s) => fmtAmt(s.organ20, s.cur), tone: (s) => s.organ20 },
    { label: "외국인 지분율", key: "holdNow", cell: (s) => fmtRatio(s.holdNow) },
    { label: "지분율 60일 변화", key: "holdChg60", cell: (s) => fmtDelta(s.holdChg60, "%p"), tone: (s) => s.holdChg60 },
  ],
  cash: [
    { label: "영업CF", key: "ocfFy", cell: (s) => fmtAmt(s.ocfFy, s.cur), tone: (s) => (s.ocfFy !== null && s.ocfFy < 0 ? -1 : null) },
    { label: "FCF", key: "fcfFy", cell: (s) => fmtAmt(s.fcfFy, s.cur), tone: (s) => (s.fcfFy !== null && s.fcfFy < 0 ? -1 : null) },
    { label: "영업CF/순이익", key: "cashConv", cell: (s) => fmtRatio(s.cashConv) },
    { label: "주당배당금", key: "dps", cell: (s) => fmtPrice(s.dps, s.cur) },
    { label: "배당수익률", key: "divYield", cell: (s) => fmtRatio(s.divYield) },
    // 추정값이라 "예상"을 붙인다(연동 문서 5장)
    { label: "다음 실적 예상", cell: (s) => (s.nextEarn ? `${s.nextEarn.replace(/-/g, ".")} 예상` : "-"), text: true },
  ],
  etf: [
    { label: "기초지수", cell: (s) => s.etfBase ?? "-", text: true },
    { label: "현재가", key: "price", cell: (s) => fmtPriceNum(s.price, s.cur) },
    { label: "1주", key: "chg1w", cell: (s) => fmtChange(s.chg1w), tone: (s) => s.chg1w ?? null },
    { label: "1개월", key: "chg1m", cell: (s) => fmtChange(s.chg1m), tone: (s) => s.chg1m },
    { label: "3개월", key: "chg3m", cell: (s) => fmtChange(s.chg3m), tone: (s) => s.chg3m },
    { label: "1년", key: "chg1y", cell: (s) => fmtChange(s.chg1y), tone: (s) => s.chg1y },
    { label: "52주 위치", key: "pos52", cell: (s) => <Pos52 v={s.pos52} /> },
    { label: "규모", key: "mcap", cell: (s) => fmtAmt(s.mcap, s.cur) },
    { label: "총보수", key: "etfFee", cell: (s) => fmtFee(s.etfFee) },
    { label: "분배수익률", key: "etfYield", cell: (s) => fmtRatio(s.etfYield) },
    { label: "괴리율", key: "etfPremium", cell: (s) => fmtDelta(s.etfPremium, "%"), tone: (s) => s.etfPremium ?? null },
  ],
};

/** 미국 상장 ETF는 원천이 기초지수, 총보수, 괴리율을 주지 않는다 */
const ETF_KRW_ONLY = new Set(["기초지수", "총보수", "괴리율"]);

/** 국내 수급(네이버 투자자별 매매동향)에서만 오는 열. 해외 목록에서는 뺀다 */
const FLOW_ONLY_KRW = new Set(["외국인 20일", "기관 20일", "외국인 지분율", "지분율 60일 변화"]);

/** 52주 저가(0)와 고가(100) 사이 위치. 숫자와 짧은 막대를 같이 */
function Pos52({ v }: { v: number | null }) {
  if (v === null) return <>-</>;
  return (
    <span className="pos52">
      <span className="pos52-track" aria-hidden="true">
        <span className="pos52-dot" style={{ left: `${Math.max(0, Math.min(100, v))}%` }} />
      </span>
      {Math.round(v)}
    </span>
  );
}

function Table({
  items,
  view,
  sort,
  dir,
  onSort,
  usd,
}: {
  items: StockCard[];
  view: Exclude<View, "card">;
  sort: SortKey;
  dir: 1 | -1;
  onSort: (k: NumKey) => void;
  /** 해외 목록. 금액은 억달러이고 외국인, 기관 수급 열이 없다 */
  usd: boolean;
}) {
  const cols = COLS[view].filter(
    (c) => !(usd && (FLOW_ONLY_KRW.has(c.label) || (view === "etf" && ETF_KRW_ONLY.has(c.label)))),
  );
  return (
    <>
      {/* stk-table--list: 휴대폰에서는 줄마다 카드로 펴서 각 값 앞에 열 이름(data-label)을 단다 (globals.css) */}
      <div className="stk-table stk-table--list">
        <table>
          <thead>
            <tr>
              <th>종목</th>
              {cols.map((c) => (
                <th
                  key={c.label}
                  className={c.text ? undefined : "num"}
                  aria-sort={c.key && sort === c.key ? (dir === -1 ? "descending" : "ascending") : undefined}
                >
                  <span className="th-in">
                    <Term label={c.label} uid={`t-${view}-${c.label}`} />
                    {c.key ? (
                      <button
                        type="button"
                        className={`th-sort${sort === c.key ? " is-on" : ""}`}
                        onClick={() => onSort(c.key!)}
                        aria-label={`${c.label} 순으로 정렬`}
                      >
                        {sort === c.key ? (dir === -1 ? "▼" : "▲") : "↕"}
                      </button>
                    ) : null}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.code}>
                <th scope="row">
                  <Link href={`/stocks/${s.code}`} scroll={false}>{s.name}</Link>
                  <small className="row-sub">{s.sector}</small>
                </th>
                {cols.map((c) => {
                  const t = c.tone ? toneOf(c.tone(s)) : "";
                  return (
                    <td key={c.label} className={`${c.text ? "faint" : "num"} ${t}`} data-label={c.label}>
                      {c.cell(s)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="stk-note">
        {view === "etf"
          ? `수익률은 분배금을 뺀 가격 기준입니다. 규모는 ETF 시가총액${usd ? "이고 단위는 달러입니다" : "입니다. 괴리율은 시장가가 NAV보다 높으면 +입니다"}. 과거 수익률은 앞으로의 수익을 보장하지 않습니다.`
          : view === "fin"
          ? `PER ${PER_DISTORTED}배 이상은 이익이 0에 가까워 생긴 왜곡이라 흐리게 표시하고 정렬에서 뒤로 보냅니다. 분기 옆 *는 다음 분기 ${usd ? "실적 발표" : "잠정실적"}가 나왔지만 분기보고서 제출 전이라 숫자에 아직 안 들어간 종목입니다.${usd ? " 해외 종목의 분기는 달력 분기로 맞췄습니다." : ""}`
          : view === "flow"
            ? usd
              ? "주가는 달러입니다. 지수 대비는 나스닥 종합(NYSE 상장은 S&P 500) 기준입니다. 52주 위치는 저가 0, 고가 100입니다."
              : "수급 금액은 일별 순매수 수량에 종가를 곱한 근사치입니다. 52주 위치는 저가 0, 고가 100입니다."
            : `현금흐름은 직전 사업연도 기준입니다. 다음 실적일은 과거 발표 패턴으로 추정한 값이라 확정 일정이 아닙니다.`}
      </p>
    </>
  );
}
