/**
 * Neon Postgres 스키마 (Drizzle).
 *
 * 설계 원칙: 개별 종목을 담을 수 있는 컬럼을 어떤 테이블에도 만들지 않는다.
 * ticker / stock_name / symbol / isin 같은 컬럼은 존재하지 않으며, 추가해서도 안 된다.
 * 섹터 근거 수치는 개별 종목이 아니라 업종 등락률(sectorIndex)만 사용한다.
 */

import {
  pgTable, serial, bigserial, integer, text, varchar, boolean, date, timestamp, uuid,
  numeric, jsonb, uniqueIndex, index, pgEnum,
} from "drizzle-orm/pg-core";

export const briefStatus = pgEnum("brief_status", ["draft", "published", "blocked"]);
export const macroKind = pgEnum("macro_kind", ["rate", "fx", "oil", "commodity", "volatility"]);
export const investorType = pgEnum("investor_type", ["foreign", "institution", "retail"]);
export const termType = pgEnum("term_type", ["name", "code", "alias", "phrase"]);
export const auditResult = pgEnum("audit_result", ["pass", "fail"]);
export const auditStage = pgEnum("audit_stage", ["ingest", "publish", "render"]);
export const topicKind = pgEnum("topic_kind", ["news", "theme", "sector"]);
/**
 * mid1~mid3은 중간 브리핑(2026-12-04). 장중 급변 때만 나오고 하루 최대 세 편이다.
 * 유니크 키 (trade_date, session)를 그대로 두려고 편마다 값을 따로 뒀다.
 */
export const briefSession = pgEnum("brief_session", ["am", "pm", "mid1", "mid2", "mid3"]);

/** 일자별 브리핑 본문. 여기에 들어가는 텍스트는 전부 차단 필터를 통과한 것만. */
export const dailyBrief = pgTable(
  "daily_brief",
  {
    id: serial("id").primaryKey(),
    tradeDate: date("trade_date").notNull(),
    /**
     * 회차 구분. 원본 루틴이 하루 두 번 쓴다.
     *   am — 07:4x 프리마켓 에디션 (전일 미국장 + 오늘 전망). 날짜 폴더 루트에 놓인다.
     *   pm — 15:3x 마감 종합 (당일 종가 확정). run-HHMM/ 하위에 놓인다.
     * 같은 날짜에 둘이 공존하므로 유니크 키는 (trade_date, session)이다.
     */
    session: briefSession("session").notNull().default("pm"),
    /** 원본 회차 식별자 (예: run-1535). 추적용이며 원본은 수정하지 않는다. */
    runId: varchar("run_id", { length: 32 }).notNull(),
    /**
     * 원고가 적어 둔 작성 기준시각 (`> 작성 시각: 2026-09-17 07:34 KST`).
     * 화면의 "원고 07:34 작성" 표기가 이 값이다. 적재 시각(publishedAt)과는 다르다 —
     * 원고가 늦게 올라오면 둘이 몇 시간씩 벌어진다.
     * 옛 회차에는 이 줄이 없어 null이고, 그때는 runId의 HHMM으로 떨어진다.
     */
    writtenAt: timestamp("written_at", { withTimezone: true }),
    headline: text("headline").notNull(),
    /** 한 줄 요약 */
    summary: text("summary").notNull(),
    /** 매크로 해설 본문 (마크다운) */
    macroCommentary: text("macro_commentary").notNull(),
    /** 시장 개요 본문 (마크다운) */
    marketSummary: text("market_summary").notNull(),
    /** [{ label, url }] 그 회차가 인용한 기사. 원고 말미 `## 출처(주요)` 목록에서 온다 */
    sources: jsonb("sources").notNull().default([]),
    status: briefStatus("status").notNull().default("draft"),
    /** 유료 전환 대비 자리. MVP에서는 전부 'free'. */
    tier: varchar("tier", { length: 16 }).notNull().default("free"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /**
     * 텔레그램 채널에 알림을 보낸 시각. **중복 발송을 막는 유일한 근거다.**
     *
     * 회차마다 슬롯이 여섯 번 돌고 손으로 재적재하는 일도 있는데, 채널에 나간 글은
     * 되돌릴 수 없다. 값이 차 있으면 다시 보내지 않는다(`--force`로만 넘긴다).
     * 컬럼을 더할 때 이미 있던 회차는 전부 지금 시각으로 찍어 과거 글이 한꺼번에
     * 나가는 사고를 막았다 (`scripts/add-notified-at.ts`).
     */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("daily_brief_trade_date_session_key").on(t.tradeDate, t.session),
    index("daily_brief_status_idx").on(t.status, t.tradeDate),
  ]
);

/**
 * 뉴스 분석 카드. 원본 리포트의 Executive Summary·핵심 테마에서 뽑는다.
 *
 * 종목명을 담는 칸은 여기에도 없다. lines는 [{label, text}] 배열이고, 들어가기 전에
 * src/lib/topics.ts가 카드 단위로, persist.ts가 적재 직전에 한 번 더 검사한다.
 */
export const briefTopic = pgTable(
  "brief_topic",
  {
    id: serial("id").primaryKey(),
    briefId: integer("brief_id").notNull().references(() => dailyBrief.id, { onDelete: "cascade" }),
    kind: topicKind("kind").notNull(),
    rank: integer("rank").notNull().default(0),
    title: text("title").notNull(),
    /** 영향도 등급 (뉴스만). 테마는 빈 문자열 */
    impact: varchar("impact", { length: 16 }).notNull().default(""),
    /** [{ label, text }] 순서 그대로 화면에 찍는다 */
    lines: jsonb("lines").notNull(),
    /** [{ label, url }] 그 카드가 인용한 기사. 매체명만 담는다 (제목에는 종목이 흔하다) */
    sources: jsonb("sources").notNull().default([]),
  },
  (t) => [index("brief_topic_brief_idx").on(t.briefId, t.kind, t.rank)]
);

/** 지수 (KOSPI, KOSDAQ, S&P500 ...). 개별 종목 아님. */
export const marketIndex = pgTable(
  "market_index",
  {
    id: serial("id").primaryKey(),
    briefId: integer("brief_id").notNull().references(() => dailyBrief.id, { onDelete: "cascade" }),
    indexCode: varchar("index_code", { length: 32 }).notNull(),
    indexName: varchar("index_name", { length: 64 }).notNull(),
    close: numeric("close", { precision: 14, scale: 2 }),
    changePct: numeric("change_pct", { precision: 8, scale: 2 }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("market_index_brief_idx").on(t.briefId)]
);

/** 금리·환율·유가·변동성 */
export const macroIndicator = pgTable(
  "macro_indicator",
  {
    id: serial("id").primaryKey(),
    briefId: integer("brief_id").notNull().references(() => dailyBrief.id, { onDelete: "cascade" }),
    kind: macroKind("kind").notNull(),
    name: varchar("name", { length: 64 }).notNull(),
    value: numeric("value", { precision: 14, scale: 4 }),
    unit: varchar("unit", { length: 16 }),
    changePct: numeric("change_pct", { precision: 8, scale: 2 }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("macro_indicator_brief_idx").on(t.briefId)]
);

/** 투자주체별 수급. 시장 전체 집계이며 종목별 수급은 담지 않는다. */
export const investorFlow = pgTable(
  "investor_flow",
  {
    id: serial("id").primaryKey(),
    briefId: integer("brief_id").notNull().references(() => dailyBrief.id, { onDelete: "cascade" }),
    market: varchar("market", { length: 16 }).notNull(),
    investor: investorType("investor").notNull(),
    /** 순매수 금액(억원). 음수면 순매도 */
    netAmount: numeric("net_amount", { precision: 16, scale: 2 }),
  },
  (t) => [index("investor_flow_brief_idx").on(t.briefId)]
);

/**
 * 업종 강약. 개별 종목을 대체하는 유일한 근거 수치.
 * 컬럼명 krxSectorCode는 KRX 업종지수를 쓰던 때 붙인 이름이다. 지금 값은 네이버 업종
 * 등락률을 registry SECTORS 코드로 묶은 것이다(scripts/fetch_market.py 참고).
 * 이름만 남겨 둔 이유는 컬럼 개명이 얻는 것보다 잃는 게 커서다.
 */
export const sectorIndex = pgTable(
  "sector_index",
  {
    id: serial("id").primaryKey(),
    briefId: integer("brief_id").notNull().references(() => dailyBrief.id, { onDelete: "cascade" }),
    krxSectorCode: varchar("krx_sector_code", { length: 32 }).notNull(),
    sectorName: varchar("sector_name", { length: 64 }).notNull(),
    changePct: numeric("change_pct", { precision: 8, scale: 2 }),
    rank: integer("rank"),
  },
  (t) => [index("sector_index_brief_idx").on(t.briefId)]
);

/** 금칙어 사전. data/ticker_names.json에서 시드한다. */
export const blockedTerm = pgTable(
  "blocked_term",
  {
    id: serial("id").primaryKey(),
    term: varchar("term", { length: 128 }).notNull(),
    termType: termType("term_type").notNull(),
    active: boolean("active").notNull().default(true),
  },
  (t) => [uniqueIndex("blocked_term_term_key").on(t.term)]
);

/** 차단 필터 검사 이력. 통과·실패 모두 남긴다. */
export const publishAudit = pgTable(
  "publish_audit",
  {
    id: serial("id").primaryKey(),
    tradeDate: date("trade_date").notNull(),
    briefId: integer("brief_id").references(() => dailyBrief.id, { onDelete: "set null" }),
    stage: auditStage("stage").notNull(),
    result: auditResult("result").notNull(),
    violationCount: integer("violation_count").notNull().default(0),
    violations: jsonb("violations"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("publish_audit_date_idx").on(t.tradeDate)]
);

/**
 * 방문 기록. **웹이 DB에 쓰는 유일한 표다** (`/api/track`).
 *
 * 브리핑 적재는 전부 로컬/Actions에서 도는 `ingest.ts`가 한다. 방문만은 브라우저에서만
 * 생기는 사실이라 파이프라인이 알 길이 없어 여기 한 자리를 열었다.
 *
 * **적는 것은 넷뿐이다** — 브라우저가 만든 무작위 UUID, 경로, 유입 도메인, 시각.
 * IP도 User-Agent도 쿼리스트링도 안 적는다(User-Agent는 봇을 거르는 데만 쓰고 버린다).
 * 종목을 담을 칸이 없는 건 다른 표와 같다.
 */
export const pageView = pgTable(
  "page_view",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /** 브라우저가 localStorage에 쥐는 난수 UUID. 서버가 심지 않는다 */
    visitorId: uuid("visitor_id").notNull(),
    /** 쿼리스트링을 뗀 경로만. `/admin`으로 시작하면 아예 안 받는다 */
    path: varchar("path", { length: 200 }).notNull(),
    /** 유입 **도메인**만. 경로·쿼리가 붙은 referrer는 그 자체로 개인정보가 될 수 있다 */
    referrerHost: varchar("referrer_host", { length: 100 }),
    /**
     * 페이지를 새로 연 첫 조회인가. 유입 집계는 이 줄만 센다 —
     * 안에서 옮겨 다닐 때는 referrer가 안 바뀌어 같은 출처가 부풀려진다.
     */
    entry: boolean("entry").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("page_view_created_idx").on(t.createdAt),
    index("page_view_visitor_idx").on(t.visitorId, t.createdAt),
  ]
);

/**
 * (폐기) 종목 브리핑 첫 판의 표. 회차 한 줄에 전부를 jsonb로 담았다.
 * 원천이 회차당 1MB 가까이로 커져(수급, 공시, 현금흐름 추가) `fin_run` + `fin_stock`으로 갈아탔다.
 * 원격에 표가 남아 있어 정의만 둔다. 읽는 코드는 없다. 지울지는 운영자가 정한다.
 */
export const stockWeekly = pgTable("stock_weekly", {
  id: serial("id").primaryKey(),
  runDate: date("run_date").notNull().unique(),
  runId: varchar("run_id", { length: 32 }).notNull(),
  data: jsonb("data").notNull(),
  summary: text("summary"),
  publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 종목 브리핑 (주간 재무 추세) 회차. **종목이 들어가는 표는 이것과 `fin_stock` 둘뿐이다.**
 *
 * 뉴스 브리핑과 별개의 지면이다(2026-11-12 사용자 결정). 연동 규격은 stock-analysis의
 * `docs/market-brief-재무연동.md`. 뉴스 적재, 텔레그램, RSS, verify.ts는 이 두 표를 읽지 않는다.
 * `scripts/add-fin-tables.ts`로 만들었다(1회성, 아무것도 지우지 않는다).
 */
export const finRun = pgTable("fin_run", {
  /** 원본 날짜 폴더 이름 */
  runDate: date("run_date").primaryKey(),
  /** 원본이 적은 수집 시각 (`2026-11-12 13:33 KST`) */
  runAt: text("run_at").notNull(),
  /** 원본 폴더 기준 상대 경로 (`2026/2026-11-12/run-1333`). 같은 날 재실행분을 가리는 근거 */
  sourcePath: text("source_path").notNull(),
  /** 수집 실패 [종목명, 사유] */
  fails: jsonb("fails").notNull().default([]),
  /** 주간 요약 원고 (`cleanSummary`를 거친 마크다운). 없는 회차도 있다 */
  summary: text("summary"),
  ingestedAt: timestamp("ingested_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 회차의 종목 한 줄. 주 1회 통째로 갈아끼우는 스냅숏이라 정규화하지 않는다 */
export const finStock = pgTable(
  "fin_stock",
  {
    runDate: date("run_date")
      .notNull()
      .references(() => finRun.runDate, { onDelete: "cascade" }),
    code: varchar("code", { length: 6 }).notNull(),
    name: text("name").notNull(),
    market: text("market"),
    /** 관심종목 그룹 (업종 분류가 아니라 사용자가 정한 묶음) */
    groupName: text("group_name").notNull(),
    /** 원본 순서. 그룹 순서가 곧 관심 순서다 */
    ord: integer("ord").notNull(),
    /** 목록 화면용 요약 (`StockCard`). 카드, 표, 산점도가 이것만 읽는다 */
    snap: jsonb("snap").notNull(),
    /** 종목 화면용 전체 (`Stock`). 분기, 연간, 주봉, 수급, 현금흐름, 배당, 공시 */
    detail: jsonb("detail").notNull(),
  },
  (t) => [uniqueIndex("fin_stock_pk").on(t.runDate, t.code)]
);

/**
 * 중간 브리핑 발동 기록 (2026-12-04). `/api/cron/flash`가 쓴다.
 *
 * 종목 칸은 없다. triggers는 지수 스냅샷([{market: "KOSPI" | "KOSDAQ" | "NQ", ...}])이고
 * 화면과 텔레그램의 사유 한 줄("코스피 장중 고점 … 대비 -6.70%")이 여기서만 나온다.
 * 원고 산문에서 숫자를 읽지 않는다(절대 규칙 4).
 *
 * status: fired(루틴을 깨웠다, 원고 대기) → published(적재됨) | expired(시간 안에 원고 없음) | failed(루틴 호출 실패)
 */
export const flashEvent = pgTable(
  "flash_event",
  {
    id: serial("id").primaryKey(),
    tradeDate: date("trade_date").notNull(),
    /** 그날 몇 번째인가. 회차 값 mid{seq}와 같다 */
    seq: integer("seq").notNull(),
    /** 원고 폴더 이름. mid1-1450 */
    runId: varchar("run_id", { length: 32 }).notNull(),
    firedAt: timestamp("fired_at", { withTimezone: true }).notNull().defaultNow(),
    triggers: jsonb("triggers").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("fired"),
    /** 루틴 실행 세션 주소(claude.ai). 원고가 안 오면 여기서 로그를 본다 */
    sessionUrl: text("session_url"),
    error: text("error"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("flash_event_trade_date_seq_key").on(t.tradeDate, t.seq)],
);
