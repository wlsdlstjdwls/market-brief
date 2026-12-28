/**
 * 중간 브리핑(2026-12-04) 회귀. 감지 규칙, 회차 이름, 사유 한 줄, 텔레그램 머리, 탭 기본값.
 */
import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  avgRangePct, evaluate, fireWasPossible, flashLine, flashSlot, krSessionOpen, routineText, thresholdOf,
  type FlashTrigger, type MarketSnap,
} from "../src/lib/flash";
import { compose, violations } from "../src/lib/notify";
import { defaultSession, sessionHref, SESSION_ORDER } from "../src/lib/queries";

const KST = (s: string) => new Date(`${s}+09:00`);

const snap = (o: Partial<MarketSnap> = {}): MarketSnap => ({
  market: "KOSPI",
  price: 5300,
  dayHigh: 5683,
  dayLow: 5252,
  prevClose: 5518,
  thresholdPct: 5.8,
  ...o,
});

const fired = (t: Partial<FlashTrigger>, at: string) => ({
  firedAt: KST(at).toISOString(),
  triggers: [
    {
      market: "KOSPI", direction: "down", stage: 1, movePct: -6, ref: 5683, price: 5340,
      prevClose: 5518, dayPct: -3.2, thresholdPct: 5.8, at: KST(at).toISOString(), ...t,
    } as FlashTrigger,
  ],
});

test("국내 기준: 평균 변동폭 x 2, 바닥 3%", () => {
  assert.equal(thresholdOf("KOSPI", 2.9), 5.8);
  assert.equal(thresholdOf("KOSPI", 1.0), 3, "조용한 장에서는 바닥 3%");
  assert.equal(thresholdOf("KOSDAQ", null), 3, "평균을 못 내면 바닥값");
  assert.equal(thresholdOf("NQ", 9), 3, "나스닥 선물은 고정 3%");
});

test("평균 변동폭은 완결 봉으로, 전일 종가 대비로 낸다", () => {
  const bars = Array.from({ length: 25 }, () => ({ high: 102, low: 98, close: 100 }));
  assert.equal(Math.round(avgRangePct(bars)! * 100) / 100, 4);
  assert.equal(avgRangePct(bars.slice(0, 5)), null, "표본이 적으면 null");
});

test("고점 대비 기준을 넘으면 발동, 못 넘으면 조용", () => {
  const now = KST("2026-12-04T14:50:00");
  const r = evaluate([snap()], [], now);
  assert.equal(r.fire, true);
  if (r.fire) {
    assert.equal(r.triggers[0].direction, "down");
    assert.equal(r.triggers[0].ref, 5683);
    assert.ok(r.triggers[0].movePct <= -5.8);
  }
  assert.deepEqual(evaluate([snap({ price: 5500 })], [], now), { fire: false, reason: "quiet" });
});

test("갭 하락도 잡는다: 고점에 전일 종가를 넣는다", () => {
  // 시가 = 고가 = 5,200(전일 5,518에서 갭 하락), 지금 5,190
  const r = evaluate([snap({ price: 5190, dayHigh: 5200, dayLow: 5180 })], [], KST("2026-12-04T09:30:00"));
  assert.equal(r.fire, true);
});

test("저점 대비 반등도 발동한다", () => {
  const r = evaluate(
    [snap({ market: "NQ", price: 27000, dayHigh: 27050, dayLow: 26000, prevClose: 26900, thresholdPct: 3 })],
    [],
    KST("2026-12-04T23:40:00"),
  );
  assert.equal(r.fire, true);
  if (r.fire) assert.equal(r.triggers[0].direction, "up");
});

test("같은 시장, 방향은 한 번. 첫 발동 가격에서 기준만큼 더 가야 추가 확대", () => {
  const prior = [fired({ price: 5340 }, "2026-12-04T10:00:00")];
  const later = KST("2026-12-04T13:00:00");
  // 5,340 → 5,300은 -0.7%라 추가 확대가 아니다
  assert.equal(evaluate([snap()], prior, later).fire, false);
  // 5,340 → 5,000은 -6.4%라 추가 확대
  const r = evaluate([snap({ price: 5000, dayLow: 4990 })], prior, later);
  assert.equal(r.fire, true);
  if (r.fire) assert.equal(r.triggers[0].stage, 2);
  // 2단계까지 갔으면 더 안 쓴다
  const two = [prior[0], fired({ stage: 2, price: 5000 }, "2026-12-04T12:00:00")];
  assert.equal(evaluate([snap({ price: 4500, dayLow: 4490 })], two, KST("2026-12-04T15:00:00")).fire, false);
});

test("직전 발동과 2시간 간격", () => {
  const prior = [fired({ market: "NQ" }, "2026-12-04T13:30:00")];
  const r = evaluate([snap()], prior, KST("2026-12-04T14:50:00"));
  assert.equal(r.fire, false);
  if (!r.fire) assert.equal(r.reason, "gap");
  assert.equal(evaluate([snap()], prior, KST("2026-12-04T15:31:00")).fire, true);
});

test("하루 최대 세 편", () => {
  const priors = [
    fired({ market: "NQ" }, "2026-12-04T01:00:00"),
    fired({ market: "NQ", direction: "up" }, "2026-12-04T04:00:00"),
    fired({ market: "KOSDAQ" }, "2026-12-04T09:30:00"),
  ];
  const r = evaluate([snap()], priors, KST("2026-12-04T14:50:00"));
  assert.equal(r.fire, false);
  if (!r.fire) assert.equal(r.reason, "daily-cap");
});

test("같은 회에 여러 시장이 넘으면 한 편으로 묶는다", () => {
  const r = evaluate(
    [snap(), snap({ market: "KOSDAQ", price: 718, dayHigh: 760, dayLow: 716, prevClose: 756, thresholdPct: 5.0 })],
    [],
    KST("2026-12-04T14:50:00"),
  );
  assert.equal(r.fire, true);
  if (r.fire) assert.deepEqual(r.triggers.map((t) => t.market), ["KOSPI", "KOSDAQ"]);
});

test("값이 비면 그 시장은 판정하지 않는다(추정으로 채우지 않는다)", () => {
  assert.equal(evaluate([snap({ price: NaN })], [], KST("2026-12-04T14:50:00")).fire, false);
});

test("자정 넘은 미국장 발동은 전날 회차, 폴더 시각은 24를 더한다", () => {
  assert.deepEqual(flashSlot(KST("2026-12-04T14:50:00"), 1), {
    tradeDate: "2026-12-04", runId: "mid1-1450", hhmm: "1450",
  });
  assert.deepEqual(flashSlot(KST("2026-12-05T02:30:00"), 3), {
    tradeDate: "2026-12-04", runId: "mid3-2630", hhmm: "2630",
  });
  // 서버가 UTC로 돌아도 같은 값(KST 고정)
  assert.equal(flashSlot(new Date("2026-12-03T23:10:00Z"), 1).tradeDate, "2026-12-04");
});

test("국내 정규장 판정", () => {
  assert.equal(krSessionOpen(KST("2026-12-04T08:59:00")), false);
  assert.equal(krSessionOpen(KST("2026-12-04T09:00:00")), true);
  assert.equal(krSessionOpen(KST("2026-12-04T15:30:00")), true);
  assert.equal(krSessionOpen(KST("2026-12-04T15:31:00")), false);
});

test("사유 한 줄: 스냅샷 숫자, KST 시각, 가운뎃점 없음, 종목 표기 없음", () => {
  const r = evaluate([snap()], [], KST("2026-12-04T14:50:00"));
  assert.ok(r.fire);
  const line = flashLine(r.fire ? r.triggers : []);
  assert.match(line, /^코스피 장중 고점 5,683\.00 대비 -6\.74% \(전일 대비 -3\.95%\), 14:50 기준$/);
  assert.ok(!line.includes("·"));
  assert.deepEqual(violations(line), []);
  assert.equal(flashLine(null), "");
});

test("루틴에 넘기는 글에 저장 경로와 스냅샷이 들어간다", () => {
  const r = evaluate([snap()], [], KST("2026-12-04T14:50:00"));
  assert.ok(r.fire);
  const text = routineText(r.fire ? r.triggers : [], flashSlot(KST("2026-12-04T14:50:00"), 1), 1);
  assert.match(text, /요약\/뉴스\/2026\/12\/2026-12-04\/mid1-1450\/일일리포트\.md/);
  assert.match(text, /"market":"KOSPI"/);
});

test("텔레그램: 중간 브리핑 머리에 사유 한 줄, 링크는 ?s=mid1", () => {
  const r = evaluate([snap()], [], KST("2026-12-04T14:50:00"));
  const { chunks, prose, url } = compose({
    tradeDate: "2026-12-04",
    session: "mid1",
    headline: "AI 기업 매출 둔화 보도에 기술주 매도",
    summary: "미국 기술주 선물이 밀리며 국내 지수도 하락폭을 키웠다.",
    flash: r.fire ? r.triggers : null,
  });
  assert.ok(url.endsWith("/brief/2026-12-04?s=mid1"));
  assert.match(chunks[0], /중간 브리핑/);
  assert.match(chunks[0], /<code>장중 급변<\/code> 코스피 장중 고점/);
  assert.ok(prose.includes("코스피 장중 고점"), "사유 줄도 검사 대상이다");
  assert.deepEqual(violations(prose), []);
});

test("마감, 아침판 링크는 예전 그대로", () => {
  const b = { tradeDate: "2026-12-04", headline: "h", summary: "s" };
  assert.ok(compose({ ...b, session: "pm" }).url.endsWith("/brief/2026-12-04"));
  assert.ok(compose({ ...b, session: "am" }).url.endsWith("/brief/2026-12-04?s=am"));
});

test("그날 기본 회차: 마감 > 가장 늦은 중간 > 아침", () => {
  assert.equal(defaultSession(["am", "pm"]), "pm");
  assert.equal(defaultSession(["am", "mid1"]), "mid1");
  assert.equal(defaultSession(["am", "mid1", "mid2"]), "mid2");
  assert.equal(defaultSession(["am"]), "am");
  assert.equal(SESSION_ORDER[0], "pm");
  assert.equal(sessionHref("/brief/2026-12-04", "pm", ["am", "pm"]), "/brief/2026-12-04");
  assert.equal(sessionHref("/brief/2026-12-04", "am", ["am", "pm"]), "/brief/2026-12-04?s=am");
  assert.equal(sessionHref("/", "mid1", ["am", "mid1"]), "/");
});

test("루틴 원고 형식이 기존 적재 필터를 그대로 탄다", async () => {
  const { buildPayload } = await import("../src/lib/extract");
  const md = `# 중간 브리핑 — 2026년 12월 4일(금) 14:58 KST 중간판
> 작성 시각: 2026-12-04 14:58 KST

## 섹션 1. Executive Summary

### 1. 오픈AI 매출 부진 보도에 AI 투자 우려 확산
- 한 줄 요약: 오픈AI의 연환산 매출이 내부 목표를 밑돌았다는 보도가 나오며 기술주 선물이 밀렸다.
- 왜 중요한가: AI 설비 투자의 회수 가능성에 대한 의심이 다시 커졌다.
- 영향도: 🔴 매우 큼
- 원문: [월스트리트저널](https://www.wsj.com/tech/ai/openai-revenue)

### 2. 삼성전자 급락
- 한 줄 요약: 삼성전자가 5% 넘게 빠졌다.
- 영향도: 🟠 큼

## 섹션 2. 한국 증시 지금
외국인이 1조원 넘게 순매도하며 반도체 대형주 중심으로 낙폭을 키웠다.

## 섹션 3. 미국 증시와 선물 지금
나스닥100 선물이 밀리고 변동성 지수 선물이 올랐다.

## 섹션 4. 예정 지표와 남은 일정
오늘 밤 미국 비농업 고용 발표가 예정돼 있다.

## 출처(주요)
- [월스트리트저널 - OpenAI revenue](https://www.wsj.com/tech/ai/openai-revenue)
`;
  const p = buildPayload({ "일일리포트.md": md }, "2026-12-04", "mid1-1450", undefined, "mid1");
  assert.equal(p.session, "mid1");
  assert.equal(p.headline, "오픈AI 매출 부진 보도에 AI 투자 우려 확산");
  assert.equal(p.topics.length, 1, "국내 종목명 카드는 버려진다");
  assert.equal(p.topics[0].impact, "매우 큼");
  assert.equal(p.topics[0].title, "오픈AI 매출 부진 보도에 AI 투자 우려 확산", "카드 번호는 뗀다");
  assert.match(p.marketSummary, /외국인이 1조원/);
  assert.match(p.macroCommentary, /비농업 고용/);
  assert.equal(p.sources.length, 1);
});

test("뒤처리 창: 휴장 회차가 160분 넘게 이어지면 DB를 깨우지 않는다", () => {
  // 2026-12-26 토, 12-27 일, 12-25 금(성탄절 휴장), 12-24 목(거래일)
  const closed = (d: string) => ["2026-12-25", "2026-12-26", "2026-12-27"].includes(d);
  assert.equal(fireWasPossible(KST("2026-12-24T10:00:00"), closed), true, "평일 장중");
  assert.equal(fireWasPossible(KST("2026-12-25T03:00:00"), closed), true, "새벽 미국장은 전날(목) 회차");
  assert.equal(fireWasPossible(KST("2026-12-25T09:00:00"), closed), true, "08시 직전 발동의 뒤처리가 남아 있을 수 있다");
  assert.equal(fireWasPossible(KST("2026-12-25T10:30:00"), closed), true, "160분 안쪽");
  assert.equal(fireWasPossible(KST("2026-12-25T11:00:00"), closed), false, "휴장일 낮");
  assert.equal(fireWasPossible(KST("2026-12-27T15:00:00"), closed), false, "일요일");
  assert.equal(fireWasPossible(KST("2026-12-28T07:40:00"), closed), false, "월요일 새벽은 일요일 회차");
  assert.equal(fireWasPossible(KST("2026-12-28T08:00:00"), closed), true, "월요일 08시부터");
});

test("앞선 발동 없이 조용하면 앞선 발동이 있어도 조용하다 (DB를 건너뛰는 근거)", () => {
  const calm = snap({ price: 5500, dayHigh: 5560, dayLow: 5480 });
  assert.equal(evaluate([calm], [], KST("2026-12-04T11:00:00")).fire, false);
  const r = evaluate([calm], [fired({}, "2026-12-04T09:40:00")], KST("2026-12-04T11:00:00"));
  assert.equal(r.fire, false);
});
