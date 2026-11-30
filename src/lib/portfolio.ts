/**
 * 포트폴리오 계산기 (2026-11-30 사용자 지시 "ISA, 연금저축, 개인계좌에 포트폴리오 짜고 배당금, 수익금 다 계산").
 * **순수 함수만** 둔다. 화면(`PortfolioCalc.tsx`)과 테스트(`tests/portfolio.test.ts`)가 같이 쓴다.
 *
 * 이 계산기는 **사용자가 고르고 넣은 대로 계산만 한다.** 종목이나 비중을 골라 주지 않는다 —
 * 골라 주는 순간 투자 조언이 된다(CLAUDE.md "유료 전환 시 주의"). 가격 상승률은 사용자가 넣는 가정이고,
 * 배당수익률 기본값은 과거 12개월 지급 실적이다. 앞으로 같다는 뜻이 아니다.
 *
 * 세법은 2026-11 기준 현행으로 잡았고 화면에서 바꿀 수 있다(`DEFAULT_RULES`). 개정되면 여기 기본값을 고친다.
 * ISA 납입, 비과세 한도 확대안(연 4,000만원, 비과세 500만원)은 2026-11 확인 시점에 출처마다 확정 여부가 엇갈려
 * 현행(연 2,000만원, 비과세 200만원, 서민형 400만원)을 기본값으로 두었다.
 *
 * 단순화한 것 (화면 안내문에도 적는다)
 * - 가격과 배당은 매달 같은 비율로 자란다고 본다. 환율은 고정이다.
 * - 비중은 늘 처음 정한 대로 유지된다(매달 납입금을 비중대로 나눠 산다).
 * - 배당은 매달 고르게 들어온다고 보고, 달력만 실제 지급 달로 나눠 보여 준다.
 * - 일반계좌 매매차익 세금은 기간 끝에 전부 판다고 가정한 값이다. 국내 주식, 국내 주식형 ETF 차익은 비과세.
 * - 금융소득 종합과세(연 2,000만원 초과), 건강보험료, 연금 수령 한도는 계산하지 않고 경고만 띄운다.
 */

export type AccountKey = "general" | "isa" | "pension";

export const ACCOUNTS: Array<{ key: AccountKey; label: string; short: string }> = [
  { key: "general", label: "일반계좌", short: "일반" },
  { key: "isa", label: "ISA (중개형)", short: "ISA" },
  { key: "pension", label: "연금저축", short: "연금" },
];

/**
 * 세금 구분
 * - "kr"    국내 주식, 국내 주식형 ETF. 일반계좌 매매차익 비과세, 배당 15.4%
 * - "other" 국내 상장 과세형 ETF(해외지수, 채권, 원자재, 커버드콜 등). 배당과 매매차익 모두 15.4%(배당소득)
 * - "us"    미국 상장. 배당은 미국에서 15% 원천징수, 매매차익은 양도소득세 22%(연 250만원 공제)
 */
export type TaxKind = "kr" | "other" | "us";

export type Asset = {
  code: string;
  name: string;
  group: string;
  kind: "etf" | "stock";
  cur: "KRW" | "USD";
  tax: TaxKind;
  /** 과거 12개월 배당(분배) 수익률 %. 없으면 0 */
  yieldPct: number;
  /** 최근 1년 가격 등락 % (참고 표시용) */
  chg1y: number | null;
  /** 최근 12개월 배당락 달(1~12). 비면 매달 고르게 나눠 보여 준다 */
  months: number[];
};

export type Holding = {
  code: string;
  /** 이 계좌 안 비중 % */
  weight: number;
  /** 배당수익률 %. 사용자가 고쳤으면 그 값, 아니면 null(자산 기본값) */
  yieldPct: number | null;
};

export type AccountPlan = {
  /** 처음 한 번 넣는 돈 (원) */
  initial: number;
  /** 매달 넣는 돈 (원) */
  monthly: number;
  holdings: Holding[];
};

export type Rules = {
  /** 국내 배당소득세 (지방세 포함) */
  divTax: number;
  /** 미국 배당 원천징수 */
  usDivTax: number;
  /** 해외주식 양도소득세, 연 기본공제 */
  usGainTax: number;
  usGainDeduct: number;
  /** ISA: 연 납입 한도, 비과세 한도(일반형, 서민형), 초과분 분리과세율 */
  isaYearCap: number;
  isaFree: number;
  isaFreeLow: number;
  isaTax: number;
  /** 연금저축: 세액공제 대상 한도, 공제율(총급여 5,500만원 이하 / 초과), 연 납입 한도(IRP 합산), 연금소득세(가정) */
  pensionCreditCap: number;
  pensionRateLow: number;
  pensionRateHigh: number;
  pensionYearCap: number;
  pensionTax: number;
  /** 금융소득 종합과세 기준 (연) */
  comprehensiveLine: number;
};

export const DEFAULT_RULES: Rules = {
  divTax: 0.154,
  usDivTax: 0.15,
  usGainTax: 0.22,
  usGainDeduct: 2_500_000,
  isaYearCap: 20_000_000,
  isaFree: 2_000_000,
  isaFreeLow: 4_000_000,
  isaTax: 0.099,
  pensionCreditCap: 6_000_000,
  pensionRateLow: 0.165,
  pensionRateHigh: 0.132,
  pensionYearCap: 18_000_000,
  pensionTax: 0.055,
  comprehensiveLine: 20_000_000,
};

export type Settings = {
  /** 기간 (년) */
  years: number;
  /** 가격 상승률 가정 (%/년). 모든 종목에 같게 건다 */
  growthPct: number;
  /** 배당을 다시 사는가 */
  reinvest: boolean;
  /** 총급여 5,500만원 이하 (연금저축 공제율) */
  lowIncome: boolean;
  /** ISA 서민형 */
  isaLow: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  years: 10,
  growthPct: 4,
  reinvest: true,
  lowIncome: false,
  isaLow: false,
};

/** 계좌에 담을 수 있나. 연금저축은 국내 상장 ETF만, ISA는 국내 상장(종목, ETF), 일반은 전부 */
export function eligible(acc: AccountKey, a: Pick<Asset, "cur" | "kind">): boolean {
  if (acc === "general") return true;
  if (a.cur !== "KRW") return false;
  return acc === "isa" ? true : a.kind === "etf";
}

export function whyNot(acc: AccountKey, a: Pick<Asset, "cur" | "kind">): string | null {
  if (eligible(acc, a)) return null;
  if (a.cur !== "KRW") return "미국 상장 종목은 ISA, 연금저축에 담을 수 없습니다.";
  return "연금저축에는 개별 종목을 담을 수 없습니다. 국내 상장 ETF만 됩니다.";
}

export type YearRow = {
  year: number;
  /** 그해 말까지 넣은 돈 누계 */
  paid: number;
  /** 그해 말 평가액 */
  value: number;
  /** 그해 받은 배당 (세전) */
  divGross: number;
  /** 그해 받은 배당 (계좌 안 세금 뗀 뒤) */
  divNet: number;
  /** 연금저축 그해 세액공제 */
  credit: number;
};

export type AccountResult = {
  key: AccountKey;
  paid: number;
  value: number;
  /** 평가 손익 (평가액 - 넣은 돈 - 다시 산 배당) */
  gain: number;
  divGross: number;
  divNet: number;
  /** 배당 받을 때 뗀 세금 누계 */
  divTaxPaid: number;
  /** 기간 끝에 정리할 때 세금 (일반: 전부 판다면, ISA: 만기 정산, 연금: 연금으로 받을 때 가정) */
  exitTax: number;
  /** 연금저축 세액공제 누계 */
  credit: number;
  /** 재투자하지 않았으면 손에 쥔 배당 누계 */
  cashOut: number;
  /** 정리 후 손에 남는 돈 = 평가액 - 정리 세금 + 손에 쥔 배당 + 세액공제 */
  net: number;
  /** 첫해 연 배당 (세전, 세후) */
  firstYearDiv: { gross: number; net: number };
  /** 첫해 달별 배당 (세후, 12칸) */
  monthly: number[];
  years: YearRow[];
  warnings: string[];
  /** 비중 합계 % */
  weightSum: number;
};

const assetOf = (assets: Map<string, Asset>, code: string) => assets.get(code);

/** 비중을 합 100으로 맞춘 값 (합이 0이면 고르게) */
function normWeights(h: Holding[]): number[] {
  const sum = h.reduce((a, x) => a + Math.max(0, x.weight), 0);
  if (sum <= 0) return h.map(() => 1 / Math.max(1, h.length));
  return h.map((x) => Math.max(0, x.weight) / sum);
}

/** 배당 세율 (받을 때 떼는 것). ISA, 연금은 계좌 안에서 떼지 않는다 */
function divTaxRate(acc: AccountKey, tax: TaxKind, r: Rules): number {
  if (acc !== "general") return 0;
  return tax === "us" ? r.usDivTax : r.divTax;
}

export function simulate(
  acc: AccountKey,
  plan: AccountPlan,
  assetList: Asset[],
  s: Settings,
  r: Rules = DEFAULT_RULES,
): AccountResult {
  const assets = new Map(assetList.map((a) => [a.code, a]));
  const hs = plan.holdings.filter((h) => {
    const a = assetOf(assets, h.code);
    return a && eligible(acc, a);
  });
  const w = normWeights(hs);
  const meta = hs.map((h) => assetOf(assets, h.code)!);
  const y = hs.map((h, i) => Math.max(0, h.yieldPct ?? meta[i].yieldPct) / 100);
  const g = Math.pow(1 + s.growthPct / 100, 1 / 12) - 1;
  const months = Math.max(1, Math.round(s.years * 12));
  const warnings: string[] = [];

  // 종목별 평가액, 취득가(세금 계산용)
  const v = hs.map(() => 0);
  const cost = hs.map(() => 0);
  let paid = 0;
  let divGross = 0;
  let divNet = 0;
  let divTaxPaid = 0;
  let cashOut = 0;
  // ISA 과세 대상 이익(배당 + 과세형 매매차익)은 끝에 계산한다
  const years: YearRow[] = [];
  let yr = { divGross: 0, divNet: 0, paidInYear: 0 };
  const monthlyFirst = new Array(12).fill(0) as number[];
  let firstGross = 0;
  let firstNet = 0;
  let credit = 0;

  const put = (amount: number) => {
    if (amount <= 0) return;
    paid += amount;
    yr.paidInYear += amount;
    hs.forEach((_, i) => {
      v[i] += amount * w[i];
      cost[i] += amount * w[i];
    });
  };

  put(plan.initial);
  for (let m = 0; m < months; m++) {
    put(plan.monthly); // 첫 달부터 매달 넣는다
    hs.forEach((_, i) => {
      v[i] *= 1 + g;
      const d = (v[i] * y[i]) / 12;
      const t = d * divTaxRate(acc, meta[i].tax, r);
      divGross += d;
      divNet += d - t;
      divTaxPaid += t;
      yr.divGross += d;
      yr.divNet += d - t;
      if (m < 12) {
        firstGross += d;
        firstNet += d - t;
      }
      if (s.reinvest) {
        v[i] += d - t;
        cost[i] += d - t;
      } else cashOut += d - t;
    });
    if ((m + 1) % 12 === 0 || m === months - 1) {
      const yearNo = Math.ceil((m + 1) / 12);
      let c = 0;
      if (acc === "pension") {
        c = Math.min(yr.paidInYear, r.pensionCreditCap) * (s.lowIncome ? r.pensionRateLow : r.pensionRateHigh);
        credit += c;
        if (yr.paidInYear > r.pensionYearCap)
          warnings.push(`${yearNo}년차 납입 ${won(yr.paidInYear)}이 연금저축 연 납입 한도(IRP 합산 ${won(r.pensionYearCap)})를 넘습니다.`);
      }
      if (acc === "isa" && yr.paidInYear > r.isaYearCap)
        warnings.push(`${yearNo}년차 납입 ${won(yr.paidInYear)}이 ISA 연 납입 한도 ${won(r.isaYearCap)}를 넘습니다. 못 넣은 한도는 다음 해로 넘어갑니다.`);
      if (acc === "general" && yr.divGross > r.comprehensiveLine)
        warnings.push(`${yearNo}년차 배당이 ${won(yr.divGross)}로 금융소득 종합과세 기준(연 ${won(r.comprehensiveLine)})을 넘습니다. 다른 소득과 합산돼 세금이 더 나올 수 있습니다.`);
      years.push({
        year: yearNo,
        paid,
        value: sum(v),
        divGross: yr.divGross,
        divNet: yr.divNet,
        credit: c,
      });
      yr = { divGross: 0, divNet: 0, paidInYear: 0 };
    }
  }

  // 첫해 달력: 연 배당을 그 종목의 지급 달로 나눈다
  firstYearCalendar(hs, meta, w, plan, y, s, acc, r, monthlyFirst);

  const value = sum(v);
  const gains = hs.map((_, i) => v[i] - cost[i]);
  let exitTax = 0;
  if (acc === "general") {
    let usGain = 0;
    hs.forEach((_, i) => {
      if (meta[i].tax === "other") exitTax += Math.max(0, gains[i]) * r.divTax;
      if (meta[i].tax === "us") usGain += gains[i];
    });
    exitTax += Math.max(0, usGain - r.usGainDeduct) * r.usGainTax;
  } else if (acc === "isa") {
    // 국내 주식, 국내 주식형 ETF 차익은 ISA 안에서도 과세 대상이 아니다. 배당과 과세형 차익만 합친다
    let taxable = divGross;
    hs.forEach((_, i) => {
      if (meta[i].tax !== "kr") taxable += gains[i];
    });
    const free = s.isaLow ? r.isaFreeLow : r.isaFree;
    exitTax = Math.max(0, taxable - free) * r.isaTax;
    if (s.years < 3) warnings.push("ISA는 3년을 채워야 비과세 혜택을 받습니다. 3년 전에 깨면 일반계좌처럼 세금을 냅니다.");
  } else {
    // 연금으로 받을 때(55세 이후, 연 수령 한도 안) 연금소득세. 공제받은 원금과 운용 수익에만 붙는다
    const creditedPrincipal = years.reduce((a, row, idx) => {
      const prevPaid = idx ? years[idx - 1].paid : 0;
      return a + Math.min(row.paid - prevPaid, r.pensionCreditCap);
    }, 0);
    const nonCredited = paid - creditedPrincipal;
    exitTax = Math.max(0, value - nonCredited) * r.pensionTax;
  }

  return {
    key: acc,
    paid,
    value,
    gain: value - paid - (s.reinvest ? divNet : 0),
    divGross,
    divNet,
    divTaxPaid,
    exitTax,
    credit,
    cashOut,
    net: value - exitTax + cashOut + credit,
    firstYearDiv: { gross: firstGross, net: firstNet },
    monthly: monthlyFirst,
    years,
    warnings,
    weightSum: plan.holdings.reduce((a, h) => a + (Number.isFinite(h.weight) ? h.weight : 0), 0),
  };
}

/** 첫해 배당을 실제 지급 달(배당락 달)로 나눈다. 지급 달을 모르면 열두 달에 고르게 */
function firstYearCalendar(
  hs: Holding[],
  meta: Asset[],
  w: number[],
  plan: AccountPlan,
  y: number[],
  s: Settings,
  acc: AccountKey,
  r: Rules,
  out: number[],
) {
  // 첫해 평균 평가액 근사: 처음 돈 + 월 납입 6개월치, 가격은 반년 자란 값
  const avg = (plan.initial + plan.monthly * 6.5) * Math.pow(1 + s.growthPct / 100, 0.5);
  hs.forEach((_, i) => {
    const yearly = avg * w[i] * y[i] * (1 - divTaxRate(acc, meta[i].tax, r));
    const ms = meta[i].months.length ? meta[i].months : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    for (const m of ms) out[m - 1] += yearly / ms.length;
  });
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

/** 원 표기 (만원, 억원) */
export function won(v: number): string {
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (a >= 1e8) {
    const eok = Math.floor(a / 1e8);
    const man = Math.round((a - eok * 1e8) / 1e4);
    return `${sign}${eok.toLocaleString("ko-KR")}억${man ? ` ${man.toLocaleString("ko-KR")}만` : ""}원`;
  }
  if (a >= 1e4) return `${sign}${Math.round(a / 1e4).toLocaleString("ko-KR")}만원`;
  return `${sign}${Math.round(a).toLocaleString("ko-KR")}원`;
}

/** 지급 달 목록 (배당락일 기준, 최근 12개월) */
export function payMonths(events: Array<{ d: string }>, asOf: string): number[] {
  const end = new Date(`${asOf}T00:00:00Z`);
  const start = new Date(end);
  start.setUTCFullYear(start.getUTCFullYear() - 1);
  const ms = new Set<number>();
  for (const e of events) {
    const t = new Date(`${e.d}T00:00:00Z`);
    if (t > start && t <= end) ms.add(t.getUTCMonth() + 1);
  }
  return [...ms].sort((a, b) => a - b);
}
