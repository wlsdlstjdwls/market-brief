/**
 * 적재 직후 페이지 캐시를 바로 버린다 (2026-11-27 추가).
 *
 * 날짜 페이지, 홈, 지난 브리핑은 `revalidate = 3600`(ISR, 2026-12-28에 300에서 늘렸다)이다. ISR은 낡은 판을 먼저 내주고
 * 뒤에서 다시 만든다. 그래서 아침판만 있던 `/brief/{날짜}`에 마감판을 넣어도 **그 뒤 첫 방문자는
 * 아침판만 있는 옛 판을 받는다.** 방문자가 적은 사이트라 그 첫 방문자가 운영자 자신이었다
 * (2026-11-26 마감판, "지난 브리핑에서 눌러도 안 나온다").
 *
 * 워크플로가 적재를 마치면 이 라우트를 부르고, 여기서 그 날짜와 목록 페이지를 무효화한다.
 * 무효화된 페이지는 다음 방문 때 새로 그려진다(옛 판을 내주지 않는다).
 *
 *   POST /api/revalidate?date=YYYY-MM-DD
 *   POST /api/revalidate?scope=stocks      종목 지면(/stocks 아래 전부, /portfolio, /calendar)
 *   Authorization: Bearer $REVALIDATE_SECRET
 *
 * 읽기도 쓰기도 DB에 하지 않는다. 캐시만 버린다.
 */
import { revalidatePath } from "next/cache";
import { timingSafeEqual } from "node:crypto";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function authorized(req: Request): boolean {
  const secret = process.env.REVALIDATE_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function POST(req: Request) {
  if (!authorized(req)) return new Response("unauthorized", { status: 401 });

  const url = new URL(req.url);
  const date = url.searchParams.get("date") ?? "";
  if (date && !DATE_RE.test(date)) return Response.json({ error: "bad date" }, { status: 400 });

  // 종목 지면: 토요일 적재, 평일 공시 갱신, 종목 뉴스 뒤에 부른다. /stocks 아래 전부(목록, 상세, 팝업, 지난 회차)
  if (url.searchParams.get("scope") === "stocks") {
    revalidatePath("/stocks", "layout");
    for (const p of ["/portfolio", "/calendar"]) revalidatePath(p);
    return Response.json({ revalidated: ["/stocks/*", "/portfolio", "/calendar"] });
  }

  const paths = ["/", "/archive", "/rss.xml", "/sitemap.xml"];
  if (date) paths.push(`/brief/${date}`);
  for (const p of paths) revalidatePath(p);

  return Response.json({ revalidated: paths });
}
