/**
 * 중간 브리핑(2026-12-04, 사용자 지시) — 장중 급변 감지 규칙. **순수 함수만 둔다.**
 *
 * 라우트(`/api/cron/flash`)가 시세를 받아 여기 넘기고, 여기가 "지금 쓸 것인가"를 정한다.
 * 화면(BriefView)과 텔레그램(notify.ts)이 발동 사유 한 줄(`flashLine`)을 같이 쓴다.
 * DB, fetch를 들여오지 않는다 — 클라이언트 번들에 딸려 가도 되고 테스트가 쉽다.
 *
 * 기준 (사용자와 합의)
 *   코스피, 코스닥   당일 고점 대비 하락 또는 저점 대비 상승이 max(3%, 최근 20거래일 평균 일중 변동폭 × 2)
 *   나스닥100 선물   고점 대비 -3%, 저점 대비 +3%
 * 고점, 저점에는 전일 종가도 넣는다. 갭으로 출발해 그대로 밀리는 날(고점 = 시가)도 잡으려는 것이다.
 *
 * 과하게 울리지 않게
 *   - 시장과 방향마다 한 번. 첫 발동 값에서 기준만큼 더 벌어지면 "추가 확대"로 한 번 더(최대 2단계)
 *   - 하루 최대 3편, 직전 발동과 2시간 간격
 *   - 같은 회에 여러 시장이 넘으면 한 편으로 묶는다
 *
 * 1년치 일봉으로 세 보면(2026-12-04) 이 기준이 시장마다 한 달 두세 번이다.
 * 고정 2%로 잡으면 코스피는 열흘에 일곱 번 울린다 — 올해 일중 변동폭 중앙값이 2.9%다.
 */

export type FlashMarket = "KOSPI" | "KOSDAQ" | "NQ";
export type FlashDirection = "down" | "up";

/** 화면, 텔레그램 이름. registry의 표준 명칭과 같은 말이다 */
export const FLASH_MARKET_NAME: Record<FlashMarket, string> = {
  KOSPI: "코스피",
  KOSDAQ: "코스닥",
  NQ: "나스닥100 선물",
};

export const FLASH_RULES = {
  /** 국내 지수 기준의 바닥 % */
  krFloorPct: 3,
  /** 국내 지수 기준 = 평균 일중 변동폭 × 이 값 */
  krRangeMult: 2,
  /** 평균을 내는 거래일 수 */
  krRangeDays: 20,
  /** 나스닥100 선물 기준 % */
  nqPct: 3,
  /** 하루 최대 편수 */
  maxPerDay: 3,
  /** 발동 사이 최소 간격(분) */
  minGapMin: 120,
  /** 시장, 방향마다 최대 단계(1 = 첫 발동, 2 = 추가 확대) */
  maxStage: 2,
} as const;

/** 한 시장의 지금 모습. 전부 실제 시세(Yahoo)에서 온다 */
export interface MarketSnap {
  market: FlashMarket;
  price: number;
  dayHigh: number;
  dayLow: number;
  prevClose: number;
  /** 이 시장의 기준 % (thresholdOf로 구한 값) */
  thresholdPct: number;
}

/** 발동 한 건에 담기는 시장 하나. flash_event.triggers에 그대로 들어간다 */
export interface FlashTrigger {
  market: FlashMarket;
  direction: FlashDirection;
  /** 1 = 첫 발동, 2 = 추가 확대 */
  stage: number;
  /** 기준점(고점 또는 저점) 대비 변동률 %. 하락이면 음수 */
  movePct: number;
  /** 기준점 값(고점 또는 저점, 전일 종가 포함) */
  ref: number;
  price: number;
  prevClose: number;
  /** 전일 종가 대비 % */
  dayPct: number;
  thresholdPct: number;
  /** 감지 시각 ISO */
  at: string;
}

export interface PriorFire {
  firedAt: string;
  triggers: FlashTrigger[];
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * 최근 완결 일봉으로 평균 일중 변동폭 %를 낸다. (고가 - 저가) / 전일 종가.
 * bars는 오래된 것부터, **오늘 진행 중인 봉은 빼고** 넘긴다.
 */
export function avgRangePct(
  bars: Array<{ high: number; low: number; close: number }>,
  days: number = FLASH_RULES.krRangeDays,
): number | null {
  const out: number[] = [];
  for (let i = bars.length - 1; i >= 1 && out.length < days; i--) {
    const { high, low } = bars[i];
    const prev = bars[i - 1].close;
    if (![high, low, prev].every((v) => Number.isFinite(v) && v > 0)) continue;
    out.push(((high - low) / prev) * 100);
  }
  if (out.length < Math.min(days, 10)) return null; // 표본이 너무 적으면 바닥값으로 떨어진다
  return out.reduce((a, b) => a + b, 0) / out.length;
}

/** 시장별 기준 % */
export function thresholdOf(market: FlashMarket, avgRange: number | null): number {
  if (market === "NQ") return FLASH_RULES.nqPct;
  const dyn = avgRange == null ? 0 : avgRange * FLASH_RULES.krRangeMult;
  return round(Math.max(FLASH_RULES.krFloorPct, dyn), 1);
}

/** 지금 고점 대비 하락폭, 저점 대비 상승폭 */
export function moves(s: MarketSnap): { down: number; up: number; refHigh: number; refLow: number } {
  const refHigh = Math.max(s.dayHigh, s.prevClose, s.price);
  const refLow = Math.min(s.dayLow, s.prevClose, s.price);
  return {
    down: (s.price / refHigh - 1) * 100,
    up: (s.price / refLow - 1) * 100,
    refHigh,
    refLow,
  };
}

export type EvalResult =
  | { fire: true; triggers: FlashTrigger[] }
  | { fire: false; reason: "quiet" | "daily-cap" | "gap"; pending?: FlashTrigger[] };

/**
 * 발동 여부. priors는 **같은 거래일**의 앞선 발동만 넘긴다.
 *
 * 추가 확대(2단계)는 첫 발동 때 가격에서 기준만큼 더 갔을 때다.
 * 고점에서 다시 재지 않는다 — 반등했다 다시 밀린 날 같은 하락을 두 번 쓰지 않으려는 것이다.
 */
export function evaluate(snaps: MarketSnap[], priors: PriorFire[], now: Date): EvalResult {
  const at = now.toISOString();
  const found: FlashTrigger[] = [];

  for (const s of snaps) {
    if (![s.price, s.dayHigh, s.dayLow, s.prevClose].every((v) => Number.isFinite(v) && v > 0)) continue;
    const m = moves(s);
    const dayPct = round((s.price / s.prevClose - 1) * 100);

    for (const direction of ["down", "up"] as const) {
      const done = priors
        .flatMap((p) => p.triggers)
        .filter((t) => t.market === s.market && t.direction === direction)
        .sort((a, b) => b.stage - a.stage);
      const last = done[0];
      const stage = (last?.stage ?? 0) + 1;
      if (stage > FLASH_RULES.maxStage) continue;

      let hit: boolean;
      if (!last) {
        hit = direction === "down" ? m.down <= -s.thresholdPct : m.up >= s.thresholdPct;
      } else {
        const fromLast = (s.price / last.price - 1) * 100;
        hit = direction === "down" ? fromLast <= -last.thresholdPct : fromLast >= last.thresholdPct;
      }
      if (!hit) continue;

      found.push({
        market: s.market,
        direction,
        stage,
        movePct: round(direction === "down" ? m.down : m.up),
        ref: round(direction === "down" ? m.refHigh : m.refLow),
        price: round(s.price),
        prevClose: round(s.prevClose),
        dayPct,
        thresholdPct: s.thresholdPct,
        at,
      });
    }
  }

  if (!found.length) return { fire: false, reason: "quiet" };
  if (priors.length >= FLASH_RULES.maxPerDay) return { fire: false, reason: "daily-cap", pending: found };
  const lastAt = Math.max(...priors.map((p) => Date.parse(p.firedAt)).filter(Number.isFinite), -Infinity);
  if (now.getTime() - lastAt < FLASH_RULES.minGapMin * 60_000) {
    return { fire: false, reason: "gap", pending: found };
  }
  return { fire: true, triggers: found };
}

/* ── KST 날짜, 회차 이름 ─────────────────────────────── */

function kstParts(d: Date): { date: string; hour: number; minute: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute) };
}

/** 미국장 밤 시간(KST 08시 전)은 전날 회차에 붙인다. 이 경계 앞뒤로 국내 장이 없다 */
export const NIGHT_CUTOFF_HOUR = 8;

/**
 * 발동이 붙는 거래일과 원고 폴더 이름.
 *
 * 자정을 넘긴 미국장 발동(KST 02:30)은 전날 회차에 붙이고, 폴더 시각은 24를 더해 `2630`으로 쓴다.
 * 그래야 같은 날짜 폴더 안에서 이름순이 곧 시간순이다.
 */
export function flashSlot(now: Date, seq: number): { tradeDate: string; runId: string; hhmm: string } {
  const k = kstParts(now);
  let tradeDate = k.date;
  let hour = k.hour;
  if (hour < NIGHT_CUTOFF_HOUR) {
    const prev = new Date(Date.parse(`${k.date}T00:00:00Z`) - 86_400_000);
    tradeDate = prev.toISOString().slice(0, 10);
    hour += 24;
  }
  const hhmm = `${String(hour).padStart(2, "0")}${String(k.minute).padStart(2, "0")}`;
  return { tradeDate, runId: `mid${seq}-${hhmm}`, hhmm };
}

/**
 * 뒤처리(원고 대기 중인 발동)를 볼 필요가 있는 시간인가 (2026-12-28, Neon 컴퓨트 한도).
 *
 * 발동은 거래일에만 나고, 발동 줄은 120분 뒤 expired로 닫힌다. 크론이 20분마다라 닫는 회는 최대 140분 뒤다.
 * 그래서 지금과 160분 전이 둘 다 휴장 회차면 살아 있는 발동이 있을 수 없다. 그때는 DB를 깨우지 않는다.
 * 회차 날짜는 KST 08시에만 바뀌므로 양 끝만 보면 된다.
 */
export const FOLLOW_WINDOW_MIN = 160;
export function fireWasPossible(now: Date, closed: (tradeDate: string) => boolean): boolean {
  return [0, FOLLOW_WINDOW_MIN].some(
    (min) => !closed(flashSlot(new Date(now.getTime() - min * 60_000), 1).tradeDate),
  );
}

/** 지금 국내 정규장 안인가(KST 09:00~15:30). 거래일 판정은 따로 한다 */
export function krSessionOpen(now: Date): boolean {
  const k = kstParts(now);
  const m = k.hour * 60 + k.minute;
  return m >= 9 * 60 && m <= 15 * 60 + 30;
}

export function kstDate(now: Date): string {
  return kstParts(now).date;
}

/* ── 사유 한 줄 ─────────────────────────────── */

const fmt = (n: number, d = 2) =>
  n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

function hhmmOf(iso: string): string {
  const k = kstParts(new Date(iso));
  return `${String(k.hour).padStart(2, "0")}:${String(k.minute).padStart(2, "0")}`;
}

/**
 * `코스피 장중 고점 5,682.55 대비 -6.70% (전일 대비 -4.61%), 14:50 기준`
 * 숫자는 발동 때 받아 둔 시세 스냅샷에서만 온다. 원고 산문에서 읽지 않는다(절대 규칙 4).
 * 가운뎃점을 쓰지 않는다.
 */
export function triggerText(t: FlashTrigger): string {
  const name = FLASH_MARKET_NAME[t.market];
  const where = t.direction === "down" ? "고점" : "저점";
  const sign = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));
  const extra = t.stage > 1 ? " 추가 확대" : "";
  return `${name}${extra} 장중 ${where} ${fmt(t.ref)} 대비 ${sign(t.movePct)}% (전일 대비 ${sign(t.dayPct)}%)`;
}

export function flashLine(triggers: FlashTrigger[] | null | undefined): string {
  if (!triggers?.length) return "";
  return `${triggers.map(triggerText).join(", ")}, ${hhmmOf(triggers[0].at)} 기준`;
}

/** 루틴에 넘기는 글. 무엇이 왜 깨웠는지, 어디에 써야 하는지 */
export function routineText(
  triggers: FlashTrigger[],
  slot: { tradeDate: string; runId: string },
  seq: number,
): string {
  const [y, m] = slot.tradeDate.split("-");
  return [
    "[중간 브리핑 요청]",
    `발동: ${flashLine(triggers)}`,
    `회차: 그날 ${seq}번째 중간 브리핑${triggers.some((t) => t.stage > 1) ? " (추가 확대)" : ""}`,
    `거래일: ${slot.tradeDate}`,
    `저장 경로: 요약/뉴스/${y}/${m}/${slot.tradeDate}/${slot.runId}/일일리포트.md`,
    "",
    "시세 스냅샷(JSON, 이 숫자만 쓴다):",
    JSON.stringify(triggers),
  ].join("\n");
}
