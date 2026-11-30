"use client";

/**
 * 포트폴리오 계산기 (2026-11-30 사용자 지시). 계산은 `src/lib/portfolio.ts`가 하고 여기는 입력과 결과만 그린다.
 *
 * - 입력은 **이 브라우저(localStorage)에만** 남는다. 서버로 보내지 않는다 — 개인정보를 받는 순간 처리방침이 바뀐다.
 * - 종목, 비중은 사용자가 고른다. 이 화면이 골라 주거나 "이 조합이 낫다"고 말하지 않는다.
 * - 종목 상세의 "계산기에 담기"(`AddToPortfolio`)는 코드를 `ADD_KEY`에 두고 이 화면으로 온다. 여기서 꺼내 담는다.
 */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { BarChart, LineChart } from "./Charts";
import {
  ACCOUNTS,
  DEFAULT_RULES,
  DEFAULT_SETTINGS,
  eligible,
  simulate,
  whyNot,
  won,
  type AccountKey,
  type AccountPlan,
  type AccountResult,
  type Asset,
  type Settings,
} from "../../lib/portfolio";

export const STORE_KEY = "thebriefing.portfolio.v1";
export const ADD_KEY = "thebriefing.portfolio.add";

type Saved = { settings: Settings; plans: Record<AccountKey, AccountPlan> };

const EMPTY: Saved = {
  settings: DEFAULT_SETTINGS,
  plans: {
    general: { initial: 0, monthly: 0, holdings: [] },
    isa: { initial: 0, monthly: 0, holdings: [] },
    pension: { initial: 0, monthly: 0, holdings: [] },
  },
};

const pct = (v: number | null | undefined, d = 1) =>
  v === null || v === undefined ? "-" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`;

/** 만원 입력칸. 비우면 0 */
function ManInput({ label, value, onChange }: { label: string; value: number; onChange: (won: number) => void }) {
  return (
    <label className="pf-field">
      <span>{label}</span>
      <span className="pf-input">
        <input
          type="number"
          inputMode="numeric"
          min={0}
          step={10}
          value={value ? Math.round(value / 1e4) : ""}
          placeholder="0"
          onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0) * 1e4)}
        />
        <em>만원</em>
      </span>
    </label>
  );
}

function NumInput({
  label,
  value,
  unit,
  step = 1,
  min = 0,
  max,
  onChange,
}: {
  label: string;
  value: number;
  unit: string;
  step?: number;
  min?: number;
  max?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="pf-field">
      <span>{label}</span>
      <span className="pf-input">
        <input
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          value={Number.isFinite(value) ? value : ""}
          onChange={(e) => onChange(Number(e.target.value) || 0)}
        />
        <em>{unit}</em>
      </span>
    </label>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" className="pf-toggle" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span className="pf-toggle-box" aria-hidden="true" />
      {label}
    </button>
  );
}

export default function PortfolioCalc({ assets, runDate }: { assets: Asset[]; runDate: string }) {
  const [saved, setSaved] = useState<Saved>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<AccountKey>("general");
  const byCode = useMemo(() => new Map(assets.map((a) => [a.code, a])), [assets]);

  // 저장값은 화면이 뜬 뒤 읽는다(서버 렌더와 어긋나지 않게). "계산기에 담기"로 넘어온 코드도 여기서 꺼낸다
  useEffect(() => {
    let next = EMPTY;
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const p = JSON.parse(raw) as Partial<Saved>;
        next = {
          settings: { ...DEFAULT_SETTINGS, ...(p.settings ?? {}) },
          plans: { ...EMPTY.plans, ...(p.plans ?? {}) },
        };
      }
      const add = localStorage.getItem(ADD_KEY);
      if (add) {
        const a = assets.find((x) => x.code === add);
        if (a) {
          // ETF면 연금, ISA부터 대 보지 않는다. 사용자가 고른 계좌가 없으니 일반계좌에 넣고 탭은 그대로 둔다
          const acc: AccountKey = "general";
          const plan = next.plans[acc];
          if (!plan.holdings.some((h) => h.code === add)) {
            next = {
              ...next,
              plans: { ...next.plans, [acc]: { ...plan, holdings: [...plan.holdings, { code: add, weight: plan.holdings.length ? 0 : 100, yieldPct: null }] } },
            };
          }
        }
        // 담은 결과를 먼저 저장하고 나서 쪽지를 지운다. StrictMode가 이 effect를 두 번 돌리는데, 쪽지만 먼저 지우면
        // 두 번째 실행이 저장 전 빈 상태를 읽어 담은 종목을 덮어썼다
        localStorage.setItem(STORE_KEY, JSON.stringify(next));
        localStorage.removeItem(ADD_KEY);
      }
    } catch {
      /* 저장소가 막힌 브라우저(사생활 모드 등)는 빈 계산기로 연다 */
    }
    setSaved(next);
    setLoaded(true);
  }, [assets]);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(saved));
    } catch {
      /* 저장 못 해도 계산은 된다 */
    }
  }, [saved, loaded]);

  const s = saved.settings;
  const setS = (patch: Partial<Settings>) => setSaved((x) => ({ ...x, settings: { ...x.settings, ...patch } }));
  const setPlan = (acc: AccountKey, patch: Partial<AccountPlan>) =>
    setSaved((x) => ({ ...x, plans: { ...x.plans, [acc]: { ...x.plans[acc], ...patch } } }));

  const results = useMemo(
    () =>
      Object.fromEntries(ACCOUNTS.map(({ key }) => [key, simulate(key, saved.plans[key], assets, s, DEFAULT_RULES)])) as Record<
        AccountKey,
        AccountResult
      >,
    [saved, assets, s],
  );
  const used = ACCOUNTS.filter(({ key }) => saved.plans[key].holdings.length || saved.plans[key].initial || saved.plans[key].monthly);
  const plan = saved.plans[tab];

  return (
    <div className="pf">
      <section className="pf-box pf-settings" aria-label="공통 가정">
        <h2>공통 가정</h2>
        <div className="pf-row">
          <NumInput label="기간" value={s.years} unit="년" min={1} max={40} onChange={(v) => setS({ years: Math.min(40, Math.max(1, Math.round(v))) })} />
          <NumInput label="가격 상승률 가정" value={s.growthPct} unit="%/년" step={0.5} min={-20} max={30} onChange={(v) => setS({ growthPct: v })} />
          <Toggle label="배당 다시 사기" on={s.reinvest} onChange={(v) => setS({ reinvest: v })} />
          <Toggle label="총급여 5,500만원 이하" on={s.lowIncome} onChange={(v) => setS({ lowIncome: v })} />
          <Toggle label="ISA 서민형" on={s.isaLow} onChange={(v) => setS({ isaLow: v })} />
        </div>
        <p className="stk-note">
          가격 상승률은 모든 종목에 똑같이 거는 가정입니다. 배당수익률은 종목마다 과거 12개월 지급 기준으로 채워 두었고 고칠 수
          있습니다.
        </p>
      </section>

      <div className="stx-view pf-tabs" role="tablist" aria-label="계좌">
        {ACCOUNTS.map(({ key, label }) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} aria-pressed={tab === key} onClick={() => setTab(key)}>
            {label} <em>{saved.plans[key].holdings.length}</em>
          </button>
        ))}
      </div>

      <section className="pf-box pf-acc" aria-label={`${ACCOUNTS.find((a) => a.key === tab)!.label} 구성`}>
        <p className="pf-acc-rule">{RULE_TEXT[tab]}</p>
        <div className="pf-row">
          <ManInput label="처음 넣는 돈" value={plan.initial} onChange={(v) => setPlan(tab, { initial: v })} />
          <ManInput label="매달 넣는 돈" value={plan.monthly} onChange={(v) => setPlan(tab, { monthly: v })} />
          <span className="pf-yearpay">
            1년에 <b>{won(plan.initial + plan.monthly * 12)}</b>
          </span>
        </div>

        <Holdings acc={tab} plan={plan} byCode={byCode} onChange={(h) => setPlan(tab, { holdings: h })} />
        <Picker acc={tab} assets={assets} held={new Set(plan.holdings.map((h) => h.code))} onAdd={(code) =>
          // 처음 담는 하나는 100%로 둔다. 둘째부터는 0에서 시작하고 "비중 똑같이"나 직접 입력으로 나눈다
          setPlan(tab, { holdings: [...plan.holdings, { code, weight: plan.holdings.length ? 0 : 100, yieldPct: null }] })
        } />
      </section>

      <Results results={results} used={used.map((a) => a.key)} settings={s} />

      <p className="stk-note">
        {runDate.replace(/-/g, ".")} 회차 숫자로 계산했습니다. 가격과 배당은 매달 같은 비율로 자라고 환율은 고정이라고 보고, 비중은 처음 정한
        대로 유지된다고 봅니다. 일반계좌 매매차익 세금은 기간 끝에 전부 판다고 가정한 값입니다. 세율과 한도는 2026년 11월 현행
        기준이며 개정되면 달라집니다. 금융소득 종합과세, 건강보험료, 연금 수령 한도는 계산하지 않습니다. 입력한 값은 이 브라우저에만
        저장됩니다.
      </p>
      <p className="stk-note">
        사용자가 넣은 가정으로 계산한 예시이며 투자 권유가 아닙니다. 과거 수익률과 배당은 앞으로를 보장하지 않습니다.
      </p>
    </div>
  );
}

const RULE_TEXT: Record<AccountKey, string> = {
  general:
    "무엇이든 담을 수 있습니다. 배당은 받을 때 15.4%(미국 상장은 미국 15%)를 뗍니다. 국내 주식, 국내 주식형 ETF 차익은 비과세이고, 국내 상장 해외, 채권 ETF 차익은 15.4%, 미국 상장 차익은 연 250만원 공제 뒤 22%입니다.",
  isa: "국내 상장 종목, ETF만 담을 수 있습니다. 계좌 안에서는 세금을 떼지 않고, 3년 뒤 정산할 때 이익에서 비과세 한도(일반 200만원, 서민형 400만원)를 뺀 몫에 9.9%를 냅니다. 연 납입 한도는 2,000만원입니다.",
  pension:
    "국내 상장 ETF만 담을 수 있습니다. 연 600만원까지 넣은 돈의 13.2%(총급여 5,500만원 이하 16.5%)를 세액공제로 돌려받고, 55세 이후 연금으로 받을 때 3.3~5.5%를 냅니다. 여기서는 5.5%로 계산합니다.",
};

/* ---------- 담은 종목 ---------- */

function Holdings({
  acc,
  plan,
  byCode,
  onChange,
}: {
  acc: AccountKey;
  plan: AccountPlan;
  byCode: Map<string, Asset>;
  onChange: (h: AccountPlan["holdings"]) => void;
}) {
  const hs = plan.holdings;
  if (!hs.length) return <p className="pf-empty">아래에서 종목이나 ETF를 찾아 담아 주세요.</p>;
  const total = hs.reduce((a, h) => a + (h.weight || 0), 0);
  const set = (i: number, patch: Partial<(typeof hs)[number]>) => onChange(hs.map((h, j) => (j === i ? { ...h, ...patch } : h)));
  const even = () => {
    const base = Math.floor(1000 / hs.length) / 10;
    onChange(hs.map((h, i) => ({ ...h, weight: i === hs.length - 1 ? Math.round((100 - base * (hs.length - 1)) * 10) / 10 : base })));
  };
  return (
    <div className="pf-hold">
      <div className="stk-table">
        <table>
          <thead>
            <tr>
              <th>담은 종목</th>
              <th className="num">1년 등락</th>
              <th className="num">배당수익률</th>
              <th className="num">비중</th>
              <th aria-label="빼기" />
            </tr>
          </thead>
          <tbody>
            {hs.map((h, i) => {
              const a = byCode.get(h.code);
              const bad = a ? whyNot(acc, a) : "이번 회차 목록에 없는 종목입니다.";
              return (
                <tr key={h.code} className={bad ? "pf-bad" : undefined}>
                  <th scope="row">
                    {a ? (
                      <Link href={`/stocks/${a.code}`}>{a.name}</Link>
                    ) : (
                      h.code
                    )}
                    <small className="row-sub">{bad ?? a?.group}</small>
                  </th>
                  <td className={`num ${a?.chg1y && a.chg1y > 0 ? "up" : a?.chg1y && a.chg1y < 0 ? "down" : ""}`}>{pct(a?.chg1y)}</td>
                  <td className="num">
                    <span className="pf-input pf-input--sm">
                      <input
                        type="number"
                        inputMode="decimal"
                        step={0.1}
                        min={0}
                        value={h.yieldPct ?? a?.yieldPct ?? 0}
                        onChange={(e) => set(i, { yieldPct: Math.max(0, Number(e.target.value) || 0) })}
                        aria-label={`${a?.name ?? h.code} 배당수익률`}
                      />
                      <em>%</em>
                    </span>
                  </td>
                  <td className="num">
                    <span className="pf-input pf-input--sm">
                      <input
                        type="number"
                        inputMode="decimal"
                        step={1}
                        min={0}
                        max={100}
                        value={h.weight || ""}
                        placeholder="0"
                        onChange={(e) => set(i, { weight: Math.max(0, Number(e.target.value) || 0) })}
                        aria-label={`${a?.name ?? h.code} 비중`}
                      />
                      <em>%</em>
                    </span>
                  </td>
                  <td>
                    <button type="button" className="pf-x" onClick={() => onChange(hs.filter((_, j) => j !== i))} aria-label={`${a?.name ?? h.code} 빼기`}>
                      빼기
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={`pf-sum${Math.abs(total - 100) > 0.05 ? " is-off" : ""}`}>
        비중 합계 <b>{total.toFixed(1)}%</b>
        {Math.abs(total - 100) > 0.05 ? <span> 합이 100이 아니면 비율대로 나눠 계산합니다.</span> : null}
        <button type="button" className="pf-link" onClick={even}>
          비중 똑같이
        </button>
      </p>
    </div>
  );
}

/* ---------- 찾아 담기 ---------- */

const norm = (x: string) => x.toLowerCase().replace(/\s+/g, "");

function Picker({ acc, assets, held, onAdd }: { acc: AccountKey; assets: Asset[]; held: Set<string>; onAdd: (code: string) => void }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "etf" | "stock">("etf");
  const list = useMemo(() => {
    const nq = norm(q);
    return assets
      .filter((a) => eligible(acc, a) && !held.has(a.code))
      .filter((a) => kind === "all" || a.kind === kind)
      .filter((a) => !nq || norm(a.name).includes(nq) || norm(a.code).includes(nq) || norm(a.group).includes(nq))
      .slice(0, 40);
  }, [assets, acc, held, kind, q]);
  return (
    <div className="pf-pick">
      <div className="pf-pick-bar">
        <input
          className="stx-search"
          type="search"
          placeholder="이름, 코드, 그룹으로 찾기 (예: 커버드콜, 배당, JEPQ)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="담을 종목 찾기"
        />
        <div className="stx-view" role="group" aria-label="종류">
          {(
            [
              ["etf", "ETF"],
              ["stock", "종목"],
              ["all", "전체"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} disabled={acc === "pension" && k === "stock"}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {list.length ? (
        <ul className="pf-pick-list">
          {list.map((a) => (
            <li key={a.code}>
              <button type="button" onClick={() => onAdd(a.code)}>
                <span className="pf-pick-name">
                  {a.name}
                  <small>{a.group}</small>
                </span>
                <span className="pf-pick-fig">배당 {a.yieldPct ? `${a.yieldPct.toFixed(1)}%` : "-"}</span>
                <span className="pf-pick-fig">1년 {pct(a.chg1y)}</span>
                <span className="pf-pick-add">담기</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pf-empty">이 계좌에 담을 수 있는 것 중에 맞는 게 없습니다.</p>
      )}
    </div>
  );
}

/* ---------- 결과 ---------- */

function Results({ results, used, settings }: { results: Record<AccountKey, AccountResult>; used: AccountKey[]; settings: Settings }) {
  if (!used.length) {
    return (
      <section className="pf-box pf-result">
        <h2>계산 결과</h2>
        <p className="pf-empty">계좌에 넣을 돈과 종목을 넣으면 여기에 결과가 나옵니다.</p>
      </section>
    );
  }
  const rs = used.map((k) => results[k]);
  const total = (f: (r: AccountResult) => number) => rs.reduce((a, r) => a + f(r), 0);
  const firstNet = total((r) => r.firstYearDiv.net);
  const tiles: Array<[string, string, string?]> = [
    ["넣은 돈", won(total((r) => r.paid)), `${settings.years}년 동안`],
    [`${settings.years}년 뒤 평가액`, won(total((r) => r.value)), `가격 연 ${settings.growthPct}% 가정`],
    ["첫해 배당 (세후)", won(firstNet), `한 달 평균 ${won(firstNet / 12)}`],
    ["받은 배당 누계 (세후)", won(total((r) => r.divNet)), settings.reinvest ? "다시 사는 데 썼습니다." : "손에 쥔 돈입니다."],
    ["세금", won(total((r) => r.divTaxPaid + r.exitTax)), "배당세와 정리할 때 세금"],
    ["연금저축 세액공제", won(total((r) => r.credit)), "돌려받는 세금 누계"],
    ["정리 후 남는 돈", won(total((r) => r.net)), "평가액 - 세금 + 세액공제"],
  ];
  const rows: Array<[string, (r: AccountResult) => string]> = [
    ["넣은 돈", (r) => won(r.paid)],
    ["평가액", (r) => won(r.value)],
    ["가격 손익", (r) => won(r.gain)],
    ["받은 배당 (세전)", (r) => won(r.divGross)],
    ["배당 받을 때 뗀 세금", (r) => won(r.divTaxPaid)],
    ["정리할 때 세금", (r) => won(r.exitTax)],
    ["세액공제", (r) => (r.key === "pension" ? won(r.credit) : "-")],
    ["정리 후 남는 돈", (r) => won(r.net)],
    ["첫해 배당 (세후)", (r) => won(r.firstYearDiv.net)],
  ];
  const years = Math.max(...rs.map((r) => r.years.length));
  const yearAt = (r: AccountResult, i: number) => r.years[Math.min(i, r.years.length - 1)];
  const labels = Array.from({ length: years }, (_, i) => `${i + 1}년`);
  const paidLine = labels.map((_, i) => rs.reduce((a, r) => a + (yearAt(r, i)?.paid ?? 0), 0) / 1e4);
  const valueLine = labels.map((_, i) => rs.reduce((a, r) => a + (yearAt(r, i)?.value ?? 0), 0) / 1e4);
  const monthly = Array.from({ length: 12 }, (_, m) => rs.reduce((a, r) => a + r.monthly[m], 0) / 1e4);
  const warnings = rs.flatMap((r) => r.warnings.map((w) => `${ACCOUNTS.find((a) => a.key === r.key)!.short}: ${w}`));
  const manFmt = (v: number) => won(v * 1e4);

  return (
    <section className="pf-box pf-result" aria-label="계산 결과">
      <h2>계산 결과</h2>
      <div className="sd-tiles pf-tiles">
        {tiles.map(([label, value, sub]) => (
          <div key={label} className="sd-tile">
            <span>{label}</span>
            <b>{value}</b>
            {sub ? <small>{sub}</small> : null}
          </div>
        ))}
      </div>

      {warnings.length ? (
        <ul className="pf-warn">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}

      <div className="stk-table">
        <table>
          <thead>
            <tr>
              <th>계좌별</th>
              {rs.map((r) => (
                <th key={r.key} className="num">
                  {ACCOUNTS.find((a) => a.key === r.key)!.label}
                </th>
              ))}
              {rs.length > 1 ? <th className="num">합계</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, f]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {rs.map((r) => (
                  <td key={r.key} className="num">
                    {f(r)}
                  </td>
                ))}
                {rs.length > 1 ? (
                  <td className="num">
                    <b>
                      {label === "세액공제"
                        ? won(total((r) => r.credit))
                        : won(
                            total((r) =>
                              label === "넣은 돈" ? r.paid
                              : label === "평가액" ? r.value
                              : label === "가격 손익" ? r.gain
                              : label === "받은 배당 (세전)" ? r.divGross
                              : label === "배당 받을 때 뗀 세금" ? r.divTaxPaid
                              : label === "정리할 때 세금" ? r.exitTax
                              : label === "정리 후 남는 돈" ? r.net
                              : r.firstYearDiv.net,
                            ),
                          )}
                    </b>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="sc-grid pf-charts">
        <figure className="sc-fig">
          <figcaption>
            평가액과 넣은 돈 <small>해마다 말, 만원</small>
          </figcaption>
          <LineChart
            labels={labels}
            series={[
              { name: "평가액", color: "--s1", values: valueLine },
              { name: "넣은 돈", color: "--s2", values: paidLine },
            ]}
            fmt={manFmt}
            zero
          />
        </figure>
        <figure className="sc-fig">
          <figcaption>
            첫해 달별 배당 <small>세후, 배당락 달 기준</small>
          </figcaption>
          <BarChart
            labels={Array.from({ length: 12 }, (_, i) => `${i + 1}월`)}
            series={[{ name: "배당", color: "--s1", values: monthly }]}
            fmt={manFmt}
          />
        </figure>
      </div>
    </section>
  );
}
