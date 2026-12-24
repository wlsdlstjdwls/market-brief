import assert from "node:assert/strict";
import { test } from "node:test";
import {
  earningEvents,
  expiryEvent,
  fomcEvent,
  kstParts,
  mergeFomc,
  monthWeeks,
  parseFomc,
  periodKo,
  reactionOf,
  sortEvents,
  toIndicatorEvent,
  usDst,
  verdictOf,
  weekStart,
} from "../src/lib/calendar";

test("한국시간으로 바꾼다. 미국 밤 발표는 한국 날짜로 같은 날 밤, 오후 발표는 다음 날 새벽", () => {
  assert.deepEqual(kstParts("2027-01-13T13:30:00.000Z"), { date: "2027-01-13", time: "22:30" });
  assert.deepEqual(kstParts("2026-12-09T19:00:00.000Z"), { date: "2026-12-10", time: "04:00" });
});

test("주의 월요일. 주말이면 다음 주", () => {
  assert.equal(weekStart("2026-12-24"), "2026-12-21");
  assert.equal(weekStart("2026-12-26"), "2026-12-28");
  assert.equal(weekStart("2026-12-27"), "2026-12-28");
});

test("달력 격자는 월요일부터 일곱 칸이고 그 달 날짜를 다 담는다", () => {
  const weeks = monthWeeks("2027-01");
  assert.equal(weeks[0][0], "2026-12-28");
  assert.ok(weeks.every((w) => w.length === 7));
  const days = weeks.flat();
  assert.ok(days.includes("2027-01-01") && days.includes("2027-01-31"));
});

test("기간 표기", () => {
  assert.equal(periodKo("Nov. 2026"), "11월");
  assert.equal(periodKo("May 2026"), "5월");
  assert.equal(periodKo("Q3 2026"), "3분기");
  assert.equal(periodKo("Dec. 10, 2026"), "");
  assert.equal(periodKo(null), "");
});

test("상회, 하회, 부합. 값이 하나라도 없으면 판정하지 않는다", () => {
  assert.equal(verdictOf(2.9, 2.7), "상회");
  assert.equal(verdictOf(-0.1, -0.2), "상회");
  assert.equal(verdictOf(2.4, 2.6), "하회");
  assert.equal(verdictOf(0.3, 0.1 + 0.2), "부합");
  assert.equal(verdictOf(null, 2.6), null);
  assert.equal(verdictOf(2.6, null), null);
});

test("원천 한 줄을 일정으로. 표에 없는 지표는 버린다", () => {
  const cpi = toIndicatorEvent({
    id: "1",
    title: "Inflation Rate YoY",
    country: "US",
    date: "2026-12-10T13:30:00.000Z",
    period: "Nov. 2026",
    actual: 3.7,
    forecast: 3.6,
    previous: 3.7,
    unit: "%",
  });
  assert.equal(cpi?.title, "11월 CPI 소비자물가");
  assert.equal(cpi?.date, "2026-12-10");
  assert.equal(cpi?.time, "22:30");
  assert.equal(cpi?.actual, "3.7%");
  assert.equal(cpi?.verdict, "상회");
  assert.equal(cpi?.hot, true);

  const nfp = toIndicatorEvent({ title: "Non Farm Payrolls", country: "US", date: "2027-01-08T13:30:00.000Z", period: "Dec. 2026", actual: null, forecast: 70, previous: -6, scale: "K" });
  assert.equal(nfp?.forecast, "7.0만 명");
  assert.equal(nfp?.previous, "-0.6만 명");
  assert.equal(nfp?.actual, null);
  assert.equal(nfp?.verdict, null);

  const rate = toIndicatorEvent({ title: "Interest Rate Decision", country: "KR", date: "2027-01-14T01:00:00.000Z", period: "Jan. 2027" });
  assert.equal(rate?.title, "금통위 기준금리 결정");
  assert.equal(rate?.time, "10:00");
  assert.equal(rate?.kind, "통화정책");

  assert.equal(toIndicatorEvent({ title: "Dallas Fed Manufacturing Index", country: "US", date: "2027-01-08T13:30:00.000Z" }), null);
  assert.equal(toIndicatorEvent({ title: "Inflation Rate YoY", country: "JP", date: "2027-01-08T13:30:00.000Z" }), null);
});

test("시장 반응은 ±0.5%를 넘어야 긍정, 부정", () => {
  assert.equal(reactionOf(0.82, "S&P500").tone, "긍정");
  assert.equal(reactionOf(-0.5, "코스피").tone, "부정");
  assert.equal(reactionOf(0.49, "코스피").tone, "중립");
  assert.equal(reactionOf(-0.82, "S&P500").basis, "발표일 S&P500 -0.82%");
});

test("연준 일정 페이지에서 회의 마지막 날을 읽는다", () => {
  const row = (m: string, d: string) =>
    `<div class="row fomc-meeting"><div class="fomc-meeting__month col-xs-5"><strong>${m}</strong></div><div class="fomc-meeting__date col-xs-4">${d}</div></div>`;
  const html =
    `<h4><a>2027 FOMC Meetings</a></h4>${row("January", "26-27")}${row("March", "16-17*")}${row("Apr/May", "30-1")}` +
    `<h4><a>2026 FOMC Meetings</a></h4>${row("December", "8-9*")}${row("August", "22 (notation vote)")}`;
  assert.deepEqual(parseFomc(html), ["2026-12-09", "2027-01-27", "2027-03-17", "2027-05-01"]);
});

test("FOMC 성명은 미 동부 14시. 겨울은 한국 04시, 서머타임은 03시", () => {
  assert.equal(usDst("2027-01-27"), false);
  assert.equal(usDst("2027-03-17"), true);
  assert.equal(usDst("2026-11-01"), false);
  const jan = fomcEvent("2027-01-27");
  assert.equal(jan.date, "2027-01-28");
  assert.equal(jan.time, "04:00");
  assert.equal(fomcEvent("2027-03-17").time, "03:00");
});

test("지표에 같은 날 금리 결정이 있으면 연준 페이지 쪽 일정은 뺀다", () => {
  const ind = toIndicatorEvent({ title: "Interest Rate", country: "US", date: "2026-12-09T19:00:00.000Z", actual: 4.25, forecast: 4.25, unit: "%" });
  assert.ok(ind);
  const merged = mergeFomc([ind], [fomcEvent("2026-12-09"), fomcEvent("2027-01-27")]);
  assert.equal(merged.filter((e) => e.date === "2026-12-10").length, 1);
  assert.equal(merged.find((e) => e.date === "2026-12-10")?.actual, "4.25%");
  assert.equal(merged.length, 2);
});

test("옵션 만기일은 둘째 목요일. 3, 6, 9, 12월은 동시 만기", () => {
  assert.equal(expiryEvent("2027-01").date, "2027-01-14");
  assert.equal(expiryEvent("2027-01").title, "코스피200 옵션 만기일");
  const dec = expiryEvent("2026-12");
  assert.equal(dec.date, "2026-12-10");
  assert.equal(dec.title, "선물, 옵션 동시 만기일");
  assert.equal(dec.hot, true);
});

test("기업 실적은 나라마다 시가총액 위쪽만, ETF는 빼고, 범위 안의 예상일만", () => {
  const cards = [
    { code: "005930", name: "가전자", cur: "KRW" as const, mcap: 500, nextEarn: "2027-01-08" },
    { code: "000660", name: "나반도체", cur: "KRW" as const, mcap: 300, nextEarn: "2027-03-30" },
    { code: "069500", name: "지수 ETF", cur: "KRW" as const, mcap: 900, nextEarn: "2027-01-09", kind: "etf" },
    { code: "NVDA", name: "엔비디아", cur: "USD" as const, mcap: 4000, nextEarn: "2027-01-20" },
    { code: "ZZZ", name: "값 없음", cur: "USD" as const, mcap: null, nextEarn: "2027-01-21" },
    // 예상일이 휴장일(신정)이나 주말이면 싣지 않는다
    { code: "000270", name: "다자동차", cur: "KRW" as const, mcap: 200, nextEarn: "2027-01-01" },
    { code: "TSLA", name: "테슬라", cur: "USD" as const, mcap: 900, nextEarn: "2027-01-02" },
  ];
  const list = earningEvents(cards, "2026-12-01", "2027-02-28");
  assert.deepEqual(list.map((e) => e.title), ["가전자 실적 (예상일)", "엔비디아 실적 (예상일)"]);
  assert.equal(list[0].country, "KR");
  assert.equal(list[1].href, "/stocks/NVDA");
  assert.ok(list.every((e) => e.est && e.kind === "실적" && e.verdict === null));
});

test("날짜, 시각 순으로 줄 세운다. 시각 없는 일정이 그날 맨 위", () => {
  const a = fomcEvent("2027-01-27");
  const b = expiryEvent("2027-01");
  const c = { ...b, id: "x", date: a.date };
  assert.deepEqual(sortEvents([a, c, b]).map((e) => e.id), [b.id, "x", a.id]);
});
