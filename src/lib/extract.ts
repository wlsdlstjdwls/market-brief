/**
 * 원본 리포트 → 종목 없는 브리핑 페이로드 변환.
 *
 * 원본은 절대 수정하지 않는다 (읽기 전용).
 * 기존 텔레그램 파이프라인과 무관하며, 이 웹 프로젝트에서만 쓰인다.
 *
 * 3중 방어
 *   1) 파일 화이트리스트  — 종목뉴스.md는 투입 자체를 거부
 *   2) 섹션 블랙리스트    — 종목·관심·갭·투자아이디어·예측검증 섹션 통째 제외
 *   3) 문단 단위 필터     — 남은 문단도 한 건이라도 걸리면 버림
 * 구조화 수치(지수·지표·업종)는 원문 문자열이 아니라 registry의 표준 명칭으로 저장한다.
 */

import { scan, stripGlobalPriceSentences } from "./guard";
import {
  splitSections, parseTables, paragraphs, cleanHeading, dedot, toNumber, toPercent,
  type Section,
} from "./markdown";
import { INDICES, MACROS, SECTORS } from "./registry";
import { cleanHeadline } from "./headline";
import { extractTopics, type DroppedTopic, type Topic } from "./topics";
import { listSources, SOURCE_HEADING, type SourceLink } from "./sources";

export type { Topic, TopicLine } from "./topics";
export type { SourceLink } from "./sources";

export const SOURCE_ALLOW = ["시황.md", "일일리포트.md", "섹터분석.md"] as const;
export const SOURCE_DENY = ["종목뉴스.md"] as const;

/** 이 단어가 헤딩 경로에 하나라도 있으면 그 섹션과 하위 전체를 버린다. */
const SECTION_DENY = [
  /종목/, /관심/, /갭\s*상승/, /갭\s*하락/, /투자\s*아이디어/,
  /추천/, /예측\s*검증/, /목표가/, /수혜/, /대장/,
];

export interface DroppedBlock {
  heading: string;
  reason: "section-denied" | "equity-mention";
  matches?: string[];
  sample: string;
}

/** mid1~mid3은 중간 브리핑(2026-12-04). 장중 급변 때만 나온다 */
export type BriefSession = "am" | "pm" | "mid1" | "mid2" | "mid3";

export interface BriefPayload {
  tradeDate: string;
  /** am = 프리마켓(07:4x), pm = 마감 종합(15:3x). 같은 날짜에 둘 다 있을 수 있다. */
  session: BriefSession;
  runId: string;
  /**
   * 원고가 적어 둔 작성 기준시각 (ISO, 예: 2026-09-17T07:34:00+09:00).
   * 원고 머리의 `> 작성 시각:` 줄에서만 온다. 그 줄이 없는 옛 회차는 null.
   * 시각만 읽는다 — 시장 수치는 원문에서 절대 읽지 않는다.
   */
  writtenAt: string | null;
  headline: string;
  summary: string;
  macroCommentary: string;
  marketSummary: string;
  /** 뉴스 분석 카드 (섹션 1 Executive Summary + 섹션 5 핵심 테마) */
  topics: Topic[];
  /** 회차 전체 출처. 원고 말미의 `## 출처(주요)` 목록에서 온다 */
  sources: SourceLink[];
  indices: Array<{ indexCode: string; indexName: string; close: number | null; changePct: number | null; sortOrder: number }>;
  macros: Array<{ kind: "rate" | "fx" | "oil" | "commodity" | "volatility"; name: string; value: number | null; unit: string; changePct: number | null; sortOrder: number }>;
  flows: Array<{ market: string; investor: "foreign" | "institution" | "retail"; netAmount: number | null }>;
  sectors: Array<{ krxSectorCode: string; sectorName: string; changePct: number | null; rank: number }>;
  dropped: DroppedBlock[];
}

export class DeniedSourceError extends Error {}

export function assertAllowedSource(fileName: string): void {
  if ((SOURCE_DENY as readonly string[]).includes(fileName)) {
    throw new DeniedSourceError(
      `${fileName}은(는) 개별 종목 뉴스라 이 파이프라인에 투입할 수 없습니다.`
    );
  }
  if (!(SOURCE_ALLOW as readonly string[]).includes(fileName)) {
    throw new DeniedSourceError(
      `${fileName}은(는) 허용 목록에 없습니다. 허용: ${SOURCE_ALLOW.join(", ")}`
    );
  }
}

const sectionDenied = (s: Section) =>
  s.path.some((h) => SECTION_DENY.some((re) => re.test(h)));

/** 문단 중 종목 언급이 전혀 없는 것만 남긴다. */
function cleanParagraphs(s: Section, dropped: DroppedBlock[]): string[] {
  const kept: string[] = [];
  for (const raw of paragraphs(s.body)) {
    // 해외 기업 시세 문장만 빼고 문단은 살린다. 남은 게 없으면 버린다.
    const p = stripGlobalPriceSentences(raw);
    if (!p) continue;
    const r = scan(p);
    if (r.violations.length) {
      dropped.push({
        heading: cleanHeading(s.heading),
        reason: "equity-mention",
        matches: [...new Set(r.violations.map((v) => v.match))],
        sample: p.slice(0, 80),
      });
      continue;
    }
    kept.push(dedot(p));
  }
  return kept;
}

/**
 * 섹션 분류.
 *
 * `path[0]`(문서 제목)은 보지 않는다. 시황.md의 제목이
 * `2026-09-18 시황 분석 (미국 증시 / 한국 증시 영향 / 거시·정책·산업 뉴스)`라서,
 * 제목까지 세면 그 파일의 **모든** 섹션이 국내·해외 양쪽 정규식에 다 걸렸다.
 * 그래서 미국 증시 마감 분석이 "국내 시장"에도 통째로 실렸다(2026-09-18 아침판).
 * 분류 근거는 그 섹션 자신의 헤딩과 상위 섹션 헤딩뿐이다.
 */
function pickSections(all: Section[], re: RegExp): Section[] {
  return all.filter((s) => s.path.slice(1).some((h) => re.test(h)));
}

/**
 * 시장 수치는 리포트 산문에서 긁지 않는다.
 * scripts/fetch_market.py가 실제 시세에서 받아 둔 JSON만 사용한다.
 * 라벨은 원문 문자열이 아니라 registry의 표준 명칭으로 치환하므로,
 * "러셀2000"처럼 종목명과 겹치는 표기가 DB에 들어갈 수 없다.
 */
export interface MarketData {
  tradeDate: string;
  fetchedAt?: string;
  indices?: Array<{ indexCode: string; close: number | null; changePct: number | null; sortOrder?: number }>;
  macros?: Array<{ key: string; value: number | null; changePct: number | null; sortOrder?: number }>;
  flows?: Array<{ market: string; investor: string; netAmount: number | null }>;
  sectors?: Array<{ krxSectorCode: string; changePct: number | null; rank?: number }>;
}

const INVESTORS = new Set(["foreign", "institution", "retail"]);

function mapIndices(md: MarketData): BriefPayload["indices"] {
  return (md.indices ?? [])
    .flatMap((r) => {
      const def = INDICES.find((d) => d.code === r.indexCode);
      if (!def) return [];
      return [{
        indexCode: def.code, indexName: def.name,
        close: r.close ?? null, changePct: r.changePct ?? null, sortOrder: def.order,
      }];
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

function mapMacros(md: MarketData): BriefPayload["macros"] {
  return (md.macros ?? [])
    .flatMap((r) => {
      const def = MACROS.find((d) => d.key === r.key);
      if (!def) return [];
      return [{
        kind: def.kind, name: def.name, unit: def.unit,
        value: r.value ?? null, changePct: r.changePct ?? null, sortOrder: def.order,
      }];
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

function mapFlows(md: MarketData): BriefPayload["flows"] {
  return (md.flows ?? []).flatMap((r) => {
    if (!INVESTORS.has(r.investor)) return [];
    if (!/^(KOSPI|KOSDAQ|전체)$/.test(r.market)) return [];
    return [{
      market: r.market,
      investor: r.investor as "foreign" | "institution" | "retail",
      netAmount: r.netAmount ?? null,
    }];
  });
}

function mapSectors(md: MarketData): BriefPayload["sectors"] {
  return (md.sectors ?? []).flatMap((r, i) => {
    const def = SECTORS.find((d) => d.code === r.krxSectorCode);
    if (!def) return [];
    return [{
      krxSectorCode: def.code, sectorName: def.name,
      changePct: r.changePct ?? null, rank: r.rank ?? i + 1,
    }];
  });
}

/**
 * 구조화 필드 최종 검증.
 * 텍스트 스캔이 아니라 registry 소속 여부로 확인한다. 화이트리스트라 더 강하다.
 */
export function assertRegistryOnly(p: BriefPayload): void {
  const bad: string[] = [];
  for (const i of p.indices)
    if (!INDICES.some((d) => d.code === i.indexCode && d.name === i.indexName))
      bad.push(`지수 ${i.indexCode}/${i.indexName}`);
  for (const m of p.macros)
    if (!MACROS.some((d) => d.name === m.name)) bad.push(`지표 ${m.name}`);
  for (const s of p.sectors)
    if (!SECTORS.some((d) => d.code === s.krxSectorCode && d.name === s.sectorName))
      bad.push(`섹터 ${s.krxSectorCode}/${s.sectorName}`);
  for (const f of p.flows)
    if (!INVESTORS.has(f.investor)) bad.push(`수급 ${f.investor}`);
  if (bad.length)
    throw new Error(`레지스트리에 없는 항목이 있습니다: ${bad.join(", ")}`);
}


/** 같은 문단은 한 번만. 공백 차이는 무시한다. */
function uniq(paras: string[]): string[] {
  const seen = new Set<string>();
  return paras.filter((p) => {
    const k = p.replace(/\s+/g, " ").trim();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** 종류와 제목이 같은 카드는 첫 장만 남기고, 종류마다 순번을 다시 매긴다. 제자리에서 고친다. */
export function dedupeTopics(topics: Topic[]): void {
  const seen = new Set<string>();
  const kept = topics.filter((t) => {
    const k = `${t.kind}\u0000${t.title.replace(/\s+/g, " ").trim()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const rank = new Map<string, number>();
  for (const t of kept) {
    const n = (rank.get(t.kind) ?? 0) + 1;
    rank.set(t.kind, n);
    t.rank = n;
  }
  topics.splice(0, topics.length, ...kept);
}

export function buildPayload(
  files: Record<string, string>,
  tradeDate: string,
  runId: string,
  market: MarketData = { tradeDate },
  session: BriefSession = "pm",
  writtenAt: string | null = null
): BriefPayload {
  for (const name of Object.keys(files)) assertAllowedSource(name);

  const dropped: DroppedBlock[] = [];
  const all: Section[] = [];
  const topics: Topic[] = [];
  const droppedTopics: DroppedTopic[] = [];
  for (const [name, md] of Object.entries(files)) {
    const sections = splitSections(md);
    topics.push(...extractTopics(sections, droppedTopics));
    for (const s of sections) {
      if (sectionDenied(s)) {
        dropped.push({
          heading: `${name} › ${cleanHeading(s.heading)}`,
          reason: "section-denied",
          sample: s.body.slice(0, 60),
        });
        continue;
      }
      all.push(s);
    }
  }

  const usSections = pickSections(all, /미국\s*증시|채권|환율|원자재|변동성|지정학|예정\s*지표/);
  const krSections = pickSections(all, /한국\s*증시|지수\s*마감|하루의\s*흐름|수급|결론/);

  /*
   * 파일을 넘나드는 중복을 걷는다. 2026-11부터 원고 루틴이 일일리포트.md의 섹션을
   * 시황.md에 그대로 복사해 두는데, 카드 중복 검사가 파일 안에서만 돌아 11-23 마감판의
   * 카드와 국내 시장 문단이 전부 두 번씩 실렸다. 먼저 나온 쪽(파일 순서)을 남긴다.
   */
  const macroParas = uniq(usSections.flatMap((s) => cleanParagraphs(s, dropped)));
  const krParas = uniq(krSections.flatMap((s) => cleanParagraphs(s, dropped)));
  dedupeTopics(topics);

  /*
   * 헤드라인은 그날 첫 뉴스 카드의 제목이다.
   * 예전에는 "코스피 6,954.52 (-0.58%)"처럼 지수 종가를 썼는데, 이 사이트가 읽히는 이유가
   * 지수 숫자가 아니라 뉴스라서 바꿨다(사용자 지시). 뉴스가 한 장도 없는 회차만 날짜로 떨어진다.
   */
  /*
   * 회차 전체 출처. 원고 말미 `## 출처(주요)` 목록이다.
   * 카드별 링크(2026-09-18 회차부터)와 겹칠 수 있지만, 카드가 종목 때문에 버려져도
   * 기사 자체는 남기는 편이 독자에게 낫다.
   */
  const briefSources = listSources(
    all
      .filter((s) => SOURCE_HEADING.test(cleanHeading(s.heading)))
      .map((s) => s.body)
      .join("\n"),
  );

  const lead = topics.find((t) => t.kind === "news") ?? topics[0];
  const headline = lead ? cleanHeadline(lead.title) : `${tradeDate} 브리핑`;
  const leadText = lead?.lines[0]?.text ?? "";

  const indices = mapIndices(market);

  const payload: BriefPayload = {
    tradeDate,
    session,
    runId,
    writtenAt,
    headline,
    summary: leadText || krParas[0] || macroParas[0] || "",
    macroCommentary: macroParas.join("\n\n"),
    marketSummary: krParas.join("\n\n"),
    topics,
    sources: briefSources,
    indices,
    macros: mapMacros(market),
    flows: mapFlows(market),
    sectors: mapSectors(market),
    dropped: [
      ...dropped,
      ...droppedTopics.map((d) => ({
        heading: d.title,
        reason: "equity-mention" as const,
        matches: d.matches,
        sample: "",
      })),
    ],
  };
  assertRegistryOnly(payload);
  return payload;
}
