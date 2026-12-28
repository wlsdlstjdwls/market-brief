import { desc, eq, sql } from "drizzle-orm";
import { db, hasDb } from "../db/index";
import { dailyBrief } from "../db/schema";

export type Brief = typeof dailyBrief.$inferSelect;
export type Session = "am" | "pm" | "mid1" | "mid2" | "mid3";

/**
 * 화면에 쓰는 이름. DB의 am/pm과 1:1이다.
 * 증시 용어(프리마켓, 마감 종합)를 쓰지 않는다 — 이 사이트는 시황이 아니라 뉴스를 싣는다.
 * 여기만 고치면 탭, 마스트헤드, 페이지 제목이 같이 바뀐다.
 */
export const SESSION_LABEL: Record<Session, string> = {
  pm: "마감 브리핑",
  am: "아침 브리핑",
  // 중간 브리핑(2026-12-04). 장중 급변 때만 나오고 하루 최대 세 편이다
  mid1: "중간 브리핑",
  mid2: "중간 브리핑 2",
  mid3: "중간 브리핑 3",
};

/**
 * 탭은 항상 이 순서다. 기본(먼저 보여줄 것)이 앞 — 그날 있는 회차 중 맨 앞이 기본이다.
 * 마감판이 있으면 마감판, 없으면 가장 늦은 중간판, 그것도 없으면 아침판.
 */
export const SESSION_ORDER: Session[] = ["pm", "mid3", "mid2", "mid1", "am"];

export function isSession(v: unknown): v is Session {
  return typeof v === "string" && (SESSION_ORDER as string[]).includes(v);
}

/** 그날 기본으로 보여 줄 회차 */
export function defaultSession(sessions: readonly Session[]): Session {
  return SESSION_ORDER.find((s) => sessions.includes(s)) ?? "pm";
}

/** 날짜 페이지 주소. 기본 회차는 `?s=`를 붙이지 않는다 */
export function sessionHref(basePath: string, s: Session, sessions?: readonly Session[]): string {
  const dflt = sessions ? defaultSession(sessions) : "pm";
  return s === dflt ? basePath : `${basePath}?s=${s}`;
}

export interface BriefListItem {
  tradeDate: string;
  headline: string;
  summary: string;
  publishedAt: Date | null;
  /** 그날 발행된 회차. 지난 브리핑 목록이 "아침, 마감" 표시를 붙이는 데 쓴다 */
  sessions: Session[];
}

/**
 * 아카이브·최근 목록용. 한 날짜에 회차가 둘이어도 한 줄로만 센다(마감 종합 우선).
 * 날짜 페이지 안에 탭이 있으므로 목록까지 두 줄로 늘릴 이유가 없다.
 *
 * DB가 없거나 아직 마이그레이션 전이면 빈 목록으로 떨어진다 (빌드 실패 방지).
 */
export async function listBriefs(limit = 60): Promise<BriefListItem[]> {
  if (!hasDb()) return [];
  try {
    const rows = await db
      .select({
        tradeDate: dailyBrief.tradeDate,
        session: dailyBrief.session,
        headline: dailyBrief.headline,
        summary: dailyBrief.summary,
        publishedAt: dailyBrief.publishedAt,
      })
      .from(dailyBrief)
      .where(eq(dailyBrief.status, "published"))
      .orderBy(desc(dailyBrief.tradeDate))
      // 날짜마다 여러 행(아침, 중간 최대 셋, 마감)이므로 넉넉히 받아서 접는다.
      .limit(limit * 5);

    const byDate = new Map<string, (typeof rows)[number]>();
    const sessionsOf = new Map<string, Session[]>();
    for (const r of rows) {
      sessionsOf.set(r.tradeDate, [...(sessionsOf.get(r.tradeDate) ?? []), r.session as Session]);
      const cur = byDate.get(r.tradeDate);
      // 같은 날짜면 SESSION_ORDER 앞쪽이 대표다(마감 > 중간 > 아침).
      const rank = (s: string) => SESSION_ORDER.indexOf(s as Session);
      if (!cur || rank(r.session) < rank(cur.session)) byDate.set(r.tradeDate, r);
    }
    return [...byDate.values()]
      .sort((a, b) => (a.tradeDate < b.tradeDate ? 1 : -1))
      .slice(0, limit)
      .map(({ tradeDate, headline, summary, publishedAt }) => ({
        tradeDate, headline, summary, publishedAt,
        sessions: SESSION_ORDER.filter((s) => (sessionsOf.get(tradeDate) ?? []).includes(s)).reverse(),
      }));
  } catch (e) {
    // 빈 값을 돌려주면 ISR이 "브리핑 없음"을 구워 멀쩡한 옛 판을 덮는다(2026-12-28 Neon 한도 초과 때 홈이 비고
    // 날짜 페이지가 404로 바뀌었다). 던지면 재생성이 실패로 끝나고 옛 판이 그대로 나간다.
    console.error("listBriefs 실패:", e);
    throw e;
  }
}

/** 화면이 쓰는 회차 한 벌. 카드가 회차 안에 같이 들어 있다. */
export interface BriefDayItem {
  brief: {
    id: number;
    tradeDate: string;
    session: Session;
    runId: string;
    writtenAt: string | null;
    publishedAt: string | null;
    headline: string;
    summary: string;
    macroCommentary: string;
    marketSummary: string;
    sources: unknown;
    /** 중간 브리핑의 발동 스냅샷(flash_event.triggers). 다른 회차는 null */
    flash: unknown;
  };
  topics: Array<{
    kind: string;
    rank: number;
    title: string;
    impact: string;
    lines: unknown;
    sources: unknown;
  }>;
}

/**
 * 한 날짜에 발행된 회차를 **전부** 읽는다. 카드까지 **질의 한 번**에 받는다.
 *
 * 전에는 ① 최근 날짜 ② 그 날짜의 회차 ③ 그 회차의 카드를 세 번 나눠 물었다.
 * Neon HTTP 드라이버는 질의마다 연결을 새로 열고, 함수와 DB가 다른 대륙에 있으면
 * 왕복 한 번이 200ms를 넘는다 — 그것만으로 0.5초가 나갔다.
 * `COALESCE`로 「날짜를 안 주면 가장 최근 날짜」까지 같은 질의 안에서 고른다.
 *
 * 회차를 골라 주지 않고 둘 다 돌려주는 이유는 화면 쪽 사정이다 — 날짜 페이지가
 * `searchParams`를 읽지 않아야 ISR 캐시가 산다. 탭 전환은 브라우저가 한다.
 *
 * @param tradeDate 비우면 가장 최근 발행 날짜
 */
export async function getBriefDay(tradeDate?: string): Promise<BriefDayItem[]> {
  if (!hasDb()) return [];
  try {
    const target = tradeDate
      ? sql`${tradeDate}::date`
      : sql`(SELECT max(trade_date) FROM daily_brief WHERE status = 'published')`;

    const res = await db.execute<BriefDayItem["brief"] & { topics: BriefDayItem["topics"] }>(
      sql`SELECT b.id,
                 b.trade_date::text                    AS "tradeDate",
                 b.session::text                       AS session,
                 b.run_id                              AS "runId",
                 b.written_at                          AS "writtenAt",
                 b.published_at                        AS "publishedAt",
                 b.headline,
                 b.summary,
                 b.macro_commentary                    AS "macroCommentary",
                 b.market_summary                      AS "marketSummary",
                 b.sources,
                 (SELECT f.triggers FROM flash_event f
                   WHERE f.trade_date = b.trade_date AND f.seq::text = substr(b.session::text, 4)
                     AND b.session::text LIKE 'mid%'
                   LIMIT 1)                            AS flash,
                 (SELECT coalesce(jsonb_agg(
                           jsonb_build_object('kind', t.kind, 'rank', t.rank, 'title', t.title,
                                              'impact', t.impact, 'lines', t.lines,
                                              'sources', t.sources)
                           ORDER BY t.kind, t.rank), '[]'::jsonb)
                    FROM brief_topic t WHERE t.brief_id = b.id) AS topics
            FROM daily_brief b
           WHERE b.status = 'published' AND b.trade_date = ${target}`,
    );
    const rows = (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as Array<
      BriefDayItem["brief"] & { topics: BriefDayItem["topics"] }
    >;

    // 탭 순서와 같게 정렬해 둔다. 화면이 순서를 다시 만들 이유가 없다.
    return SESSION_ORDER.flatMap((s) => {
      const r = rows.find((x) => x.session === s);
      if (!r) return [];
      const { topics, ...brief } = r;
      return [{ brief, topics: topics ?? [] }];
    });
  } catch (e) {
    // 빈 값을 돌려주면 ISR이 "브리핑 없음"을 구워 멀쩡한 옛 판을 덮는다(2026-12-28 Neon 한도 초과 때 홈이 비고
    // 날짜 페이지가 404로 바뀌었다). 던지면 재생성이 실패로 끝나고 옛 판이 그대로 나간다.
    console.error("getBriefDay 실패:", e);
    throw e;
  }
}

/**
 * 한 회차만. 홈과 아카이브처럼 탭이 없는 자리가 쓴다.
 *
 * @param session 비우면 마감 브리핑 우선
 */
export async function getBrief(tradeDate?: string, session?: Session) {
  const items = await getBriefDay(tradeDate);
  if (!items.length) return null;
  const sessions = items.map((i) => i.brief.session);
  // 요청한 회차가 그날 없으면(아침판만 있는 날에 pm 요청 등) 있는 것으로 떨어진다.
  const picked =
    (session && items.find((i) => i.brief.session === session)) ??
    items.find((i) => i.brief.session === "pm") ??
    items[0];
  return { brief: picked.brief, topics: picked.topics, sessions };
}
