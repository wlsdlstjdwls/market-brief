import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  DEFAULT_RULES,
  DEFAULT_SETTINGS,
  eligible,
  payMonths,
  simulate,
  won,
  type Asset,
} from "../src/lib/portfolio";

const kr: Asset = { code: "069500", name: "KODEX 200", group: "", kind: "etf", cur: "KRW", tax: "kr", yieldPct: 2, chg1y: null, months: [1, 4, 7, 10] };
const krOther: Asset = { ...kr, code: "360750", name: "TIGER 미국S&P500", tax: "other" };
const us: Asset = { ...kr, code: "SPY", name: "SPY", cur: "USD", tax: "us" };
const stock: Asset = { ...kr, code: "005930", name: "삼성전자", kind: "stock" };
const assets = [kr, krOther, us, stock];
const flat = { ...DEFAULT_SETTINGS, years: 1, growthPct: 0, reinvest: false };

test("계좌별로 담을 수 있는 것: 연금은 국내 ETF만, ISA는 국내 상장만", () => {
  assert.equal(eligible("general", us), true);
  assert.equal(eligible("isa", us), false);
  assert.equal(eligible("isa", stock), true);
  assert.equal(eligible("pension", stock), false);
  assert.equal(eligible("pension", kr), true);
});

test("일반계좌 국내 배당은 15.4%를 떼고, 국내 주식형 차익은 비과세", () => {
  const r = simulate("general", { initial: 10_000_000, monthly: 0, holdings: [{ code: "069500", weight: 100, yieldPct: null }] }, assets, flat);
  // 1,000만원 x 2% = 20만원, 세후 16.92만원
  assert.ok(Math.abs(r.divGross - 200_000) < 1);
  assert.ok(Math.abs(r.divNet - 169_200) < 1);
  assert.equal(r.exitTax, 0);
  assert.equal(r.paid, 10_000_000);
});

test("일반계좌 과세형 ETF 차익은 15.4%, 미국 상장은 250만원 공제 후 22%", () => {
  const s = { ...flat, growthPct: 10 };
  const other = simulate("general", { initial: 10_000_000, monthly: 0, holdings: [{ code: "360750", weight: 100, yieldPct: 0 }] }, assets, s);
  assert.ok(Math.abs(other.exitTax - 1_000_000 * 0.154) < 5);
  const u = simulate("general", { initial: 10_000_000, monthly: 0, holdings: [{ code: "SPY", weight: 100, yieldPct: 0 }] }, assets, s);
  assert.equal(u.exitTax, 0); // 차익 100만원 < 공제 250만원
  const big = simulate("general", { initial: 50_000_000, monthly: 0, holdings: [{ code: "SPY", weight: 100, yieldPct: 0 }] }, assets, s);
  assert.ok(Math.abs(big.exitTax - (5_000_000 - 2_500_000) * 0.22) < 10);
});

test("ISA는 계좌 안에서 떼지 않고 비과세 한도 넘는 몫만 9.9%", () => {
  const r = simulate("isa", { initial: 20_000_000, monthly: 0, holdings: [{ code: "069500", weight: 100, yieldPct: 20 }] }, assets, { ...flat, years: 3 });
  assert.equal(r.divTaxPaid, 0);
  assert.ok(Math.abs(r.exitTax - Math.max(0, r.divGross - DEFAULT_RULES.isaFree) * 0.099) < 1);
  assert.ok(simulate("isa", { initial: 1e6, monthly: 0, holdings: [{ code: "069500", weight: 100, yieldPct: null }] }, assets, flat).warnings.some((w) => w.includes("3년")));
});

test("연금저축 세액공제는 연 600만원까지, 총급여 구간으로 16.5% / 13.2%", () => {
  const plan = { initial: 0, monthly: 1_000_000, holdings: [{ code: "069500", weight: 100, yieldPct: 0 }] };
  const hi = simulate("pension", plan, assets, flat);
  assert.ok(Math.abs(hi.credit - 6_000_000 * 0.132) < 1);
  const lo = simulate("pension", plan, assets, { ...flat, lowIncome: true });
  assert.ok(Math.abs(lo.credit - 6_000_000 * 0.165) < 1);
});

test("담을 수 없는 종목은 계산에서 빠진다", () => {
  const r = simulate("pension", { initial: 1e6, monthly: 0, holdings: [{ code: "SPY", weight: 100, yieldPct: null }] }, assets, flat);
  assert.equal(r.value, 0);
});

test("첫해 달력은 지급 달로만 나눈다", () => {
  const r = simulate("general", { initial: 12_000_000, monthly: 0, holdings: [{ code: "069500", weight: 100, yieldPct: null }] }, assets, flat);
  assert.equal(r.monthly.filter((v) => v > 0).length, 4);
  assert.equal(r.monthly[1], 0);
});

test("지급 달과 원 표기", () => {
  assert.deepEqual(payMonths([{ d: "2025-10-30" }, { d: "2026-01-29" }, { d: "2024-04-29" }], "2026-11-28"), [1]);
  assert.equal(won(123_456_789), "1억 2,346만원");
  assert.equal(won(35_000), "4만원");
});
