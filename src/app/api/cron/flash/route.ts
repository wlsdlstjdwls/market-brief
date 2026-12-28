/**
 * 중간 브리핑 (2026-12-04, 사용자 지시) — 장중 급변 감지와 그 뒤처리.
 *
 *   Vercel Cron(20분마다) → 여기
 *     ① 앞서 깨운 루틴의 원고가 올라왔나 본다. 안 올라왔으면 daily-update.yml을 mid{n}으로 다시 부른다
 *        (최근 160분 안에 flash-request.yml 런이 있을 때만 DB를 읽는다)
 *     ② 코스피, 코스닥(국내 정규장 안), 나스닥100 선물의 시세를 받아 기준을 넘었나 본다(src/lib/flash.ts)
 *     ③ 넘었으면 flash_event에 한 줄 쓰고 claude.ai 루틴을 깨운다
 *        기본: flash-request.yml을 불러 "[중간 브리핑]" 이슈를 연다 → 루틴의 GitHub 트리거가 깨어난다
 *        FLASH_ROUTINE_TOKEN이 있으면 루틴 API를 바로 부른다(2026-12-04 화면에서 토큰 발급이 실패해 지금은 없다)
 *   루틴 → 원고를 stock-analysis의 {날짜}/mid{n}-{HHMM}/일일리포트.md에 푸시
 *   다음 회의 ①이 적재 워크플로를 부른다 → ingest(mid{n}) → 캐시 갱신 → 텔레그램
 *
 * **웹이 DB에 쓰는 두 번째 자리다**(첫째는 방문 집계). 쓰는 것은 flash_event 한 표뿐이다.
 *
 * 손으로 찔러 보기: `?dry=1`이면 시세와 판정만 돌려주고 아무것도 쓰거나 깨우지 않는다.
 *
 * 환경변수 (Vercel Production)
 *   CRON_SECRET            Vercel cron이 싣는 Bearer
 *   GH_DISPATCH_TOKEN      기존 값. 적재 워크플로와 flash-request.yml을 부른다
 *   FLASH_ROUTINE_ID       선택. 루틴 API를 직접 부를 때만
 *   FLASH_ROUTINE_TOKEN    선택. 그 루틴의 API 트리거 토큰(sk-ant-oat01-…)
 *   GH_REPO                선택
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, hasDb } from "../../../../db/index";
import { dailyBrief, flashEvent } from "../../../../db/schema";
import { nonTradingReason } from "../../../../lib/trading-day";
import {
  evaluate, fireWasPossible, flashSlot, FOLLOW_WINDOW_MIN, krSessionOpen, kstDate, routineText,
  type FlashMarket, type FlashTrigger, type MarketSnap, type PriorFire,
} from "../../../../lib/flash";
import { flashSnap } from "../../../../lib/flash-quotes";

export const dynamic = "force-dynamic";

const REPO = process.env.GH_REPO ?? "wlsdlstjdwls/market-brief";
const WORKFLOW = "daily-update.yml";

/** 루틴을 깨운 뒤 적재를 처음 두드릴 때까지(원고 쓰는 시간), 그리고 포기할 때까지 */
const INGEST_AFTER_MIN = 8;
const EXPIRE_AFTER_MIN = 120;

async function dispatch(tradeDate: string, session: string): Promise<string | null> {
  return dispatchWorkflow(WORKFLOW, { trade_date: tradeDate, session });
}

async function dispatchWorkflow(workflow: string, inputs: Record<string, string>): Promise<string | null> {
  const token = process.env.GH_DISPATCH_TOKEN;
  if (!token) return "GH_DISPATCH_TOKEN 없음";
  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
    },
    body: JSON.stringify({ ref: "main", inputs }),
  });
  return res.ok ? null : `workflow_dispatch ${res.status}: ${(await res.text()).slice(0, 200)}`;
}

/** 루틴 API 트리거. 같은 호출을 다시 보내면 세션이 하나 더 생긴다(멱등 키가 없다) — 재시도하지 않는다 */
async function fireRoutine(text: string, title: string): Promise<{ url?: string; error?: string }> {
  const id = process.env.FLASH_ROUTINE_ID;
  const token = process.env.FLASH_ROUTINE_TOKEN;
  // 토큰이 없으면 이슈 경로. 이슈 제목 "[중간 브리핑]"과 작성자 github-actions[bot]이 루틴 트리거 조건이다
  if (!id || !token) {
    const err = await dispatchWorkflow("flash-request.yml", { title, body: text });
    return err ? { error: err } : { url: `https://github.com/${REPO}/issues?q=is%3Aissue` };
  }
  try {
    const res = await fetch(`https://api.anthropic.com/v1/claude_code/routines/${encodeURIComponent(id)}/fire`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      claude_code_session_url?: string;
      error?: { message?: string };
    };
    if (!res.ok) return { error: `routine ${res.status}: ${body.error?.message ?? ""}`.slice(0, 300) };
    return { url: body.claude_code_session_url };
  } catch (e) {
    return { error: `routine: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * 최근에 루틴을 깨운 적이 있나. DB 대신 GitHub에 묻는다(flash-request.yml 런이 곧 발동 기록이다).
 * 루틴 API를 직접 부르는 설정이거나 GitHub가 답을 못 하면 "있을 수 있다"로 보고 DB를 읽는다.
 */
async function recentFlashRequest(now: Date): Promise<boolean> {
  const token = process.env.GH_DISPATCH_TOKEN;
  if (!token || (process.env.FLASH_ROUTINE_ID && process.env.FLASH_ROUTINE_TOKEN)) return true;
  const since = new Date(now.getTime() - FOLLOW_WINDOW_MIN * 60_000).toISOString().slice(0, 19) + "Z";
  try {
    const res = await fetch(
      `https://api.github.com/repos/${REPO}/actions/workflows/flash-request.yml/runs?per_page=1&created=${encodeURIComponent(`>=${since}`)}`,
      {
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      },
    );
    if (!res.ok) return true;
    const body = (await res.json()) as { total_count?: number };
    return typeof body.total_count === "number" ? body.total_count > 0 : true;
  } catch {
    return true;
  }
}

/** ① 원고 대기 중인 발동의 뒤처리 */
async function followUp(now: Date): Promise<Array<Record<string, unknown>>> {
  const pending = await db
    .select()
    .from(flashEvent)
    .where(eq(flashEvent.status, "fired"))
    .orderBy(asc(flashEvent.firedAt));
  const out: Array<Record<string, unknown>> = [];

  for (const ev of pending) {
    const session = `mid${ev.seq}` as "mid1" | "mid2" | "mid3";
    const ageMin = (now.getTime() - ev.firedAt.getTime()) / 60_000;
    const [done] = await db
      .select({ id: dailyBrief.id })
      .from(dailyBrief)
      .where(
        and(
          eq(dailyBrief.tradeDate, ev.tradeDate),
          eq(dailyBrief.session, session),
          eq(dailyBrief.status, "published"),
        ),
      )
      .limit(1);

    if (done) {
      await db.update(flashEvent).set({ status: "published", updatedAt: now }).where(eq(flashEvent.id, ev.id));
      out.push({ runId: ev.runId, status: "published" });
    } else if (ageMin > EXPIRE_AFTER_MIN) {
      await db
        .update(flashEvent)
        .set({ status: "expired", error: "원고가 시간 안에 오지 않았다", updatedAt: now })
        .where(eq(flashEvent.id, ev.id));
      out.push({ runId: ev.runId, status: "expired" });
    } else if (ageMin >= INGEST_AFTER_MIN) {
      // 원고가 아직 없으면 워크플로가 --skip-missing으로 조용히 끝난다. 20분마다 다시 온다.
      const err = await dispatch(ev.tradeDate, session);
      out.push({ runId: ev.runId, status: "waiting", dispatched: !err, error: err ?? undefined });
    } else {
      out.push({ runId: ev.runId, status: "writing" });
    }
  }
  return out;
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const dry = new URL(req.url).searchParams.get("dry") === "1";
  const now = new Date();
  const db_ = hasDb();

  // DB는 필요할 때만 깨운다(2026-12-28). Neon 무료 컴퓨트는 한 번 깨면 5분을 켜 두는데
  // 20분마다 무조건 읽던 것이 한 달 한도(100 CU-시간)의 절반 가까이를 썼다.
  const mayBePending =
    !dry && db_ && fireWasPossible(now, (d) => !!nonTradingReason(d)) && (await recentFlashRequest(now));
  const followed = mayBePending ? await followUp(now).catch((e) => [{ error: String(e) }]) : [];

  // 이 발동이 붙을 거래일. KST 08시 전 미국장은 전날 회차다(flashSlot 주석)
  const tradeDate = flashSlot(now, 1).tradeDate;
  const closed = nonTradingReason(tradeDate);
  if (closed) return Response.json({ ok: true, skipped: closed, tradeDate, followed });

  // 국내 지수는 그날 정규장 안에서만 본다. 나스닥100 선물은 시세가 살아 있으면 언제나 본다
  const markets: FlashMarket[] = ["NQ"];
  if (krSessionOpen(now) && tradeDate === kstDate(now)) markets.unshift("KOSPI", "KOSDAQ");

  const snaps = (await Promise.all(markets.map((m) => flashSnap(m, now)))).filter(
    (s): s is MarketSnap => !!s,
  );

  // 앞선 발동이 없다고 치고도 조용하면 앞선 발동이 있어도 조용하다(2단계는 1단계보다 더 간 자리다).
  // 그래서 기준을 넘은 시장이 있을 때만 DB에서 앞선 발동을 읽는다.
  const quiet = evaluate(snaps, [], now);
  if (!quiet.fire) return Response.json({ ok: true, tradeDate, markets, snaps, followed, result: quiet, dry });

  const priorsRows = db_
    ? await db
        .select({ firedAt: flashEvent.firedAt, triggers: flashEvent.triggers, seq: flashEvent.seq })
        .from(flashEvent)
        .where(
          and(
            eq(flashEvent.tradeDate, tradeDate),
            // 루틴 호출에 실패한 줄은 세지 않는다. 다음 회에 다시 깨운다
            inArray(flashEvent.status, ["fired", "published", "expired"]),
          ),
        )
    : [];
  const priors: PriorFire[] = priorsRows.map((r) => ({
    firedAt: r.firedAt.toISOString(),
    triggers: r.triggers as FlashTrigger[],
  }));

  const result = evaluate(snaps, priors, now);
  const base = { ok: true, tradeDate, markets, snaps, followed, result };
  if (dry || !result.fire) return Response.json({ ...base, dry });
  if (!db_) return Response.json({ ...base, error: "DB 없음" }, { status: 500 });

  // seq는 실패한 줄까지 포함해 센다 — 유니크 키(trade_date, seq)가 같은 회의 중복 발동도 막는다
  const all = await db
    .select({ seq: flashEvent.seq, status: flashEvent.status, id: flashEvent.id })
    .from(flashEvent)
    .where(eq(flashEvent.tradeDate, tradeDate));
  const failed = all.find((r) => r.status === "failed");
  const seq = failed?.seq ?? all.length + 1;
  if (seq > 3) return Response.json({ ...base, skipped: "daily-cap" });

  const slot = flashSlot(now, seq);
  try {
    if (failed) {
      await db
        .update(flashEvent)
        .set({ runId: slot.runId, firedAt: now, triggers: result.triggers, status: "fired", error: null, updatedAt: now })
        .where(eq(flashEvent.id, failed.id));
    } else {
      await db.insert(flashEvent).values({
        tradeDate, seq, runId: slot.runId, firedAt: now, triggers: result.triggers, status: "fired",
      });
    }
  } catch (e) {
    // 같은 순간 두 호출이 겹치면 유니크 키가 한쪽을 막는다. 막힌 쪽은 아무것도 안 한다
    return Response.json({ ...base, skipped: "race", error: String(e) });
  }

  const fired = await fireRoutine(
    routineText(result.triggers, slot, seq),
    `[중간 브리핑] ${slot.tradeDate} ${slot.runId}`,
  );
  await db
    .update(flashEvent)
    .set(
      fired.error
        ? { status: "failed", error: fired.error, updatedAt: new Date() }
        : { sessionUrl: fired.url ?? null, updatedAt: new Date() },
    )
    .where(and(eq(flashEvent.tradeDate, tradeDate), eq(flashEvent.seq, seq)));

  if (fired.error) console.error(`중간 브리핑 루틴 호출 실패: ${fired.error}`);
  return Response.json({ ...base, fired: { seq, runId: slot.runId, ...fired } }, { status: fired.error ? 502 : 200 });
}
