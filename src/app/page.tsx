import BriefDay from "../components/BriefDay";
import Shell from "../components/Shell";
import WeekStrip from "../components/calendar/WeekStrip";
import { getMarketCalendar } from "../lib/calendar-sources";
import { getBriefDay, listBriefs } from "../lib/queries";

// 새 회차는 적재 워크플로가 /api/revalidate로 바로 띄운다. 주기는 그물일 뿐이라 길게 둔다(Neon 컴퓨트 한도, 2026-12-28)
export const revalidate = 3600;

/**
 * 홈은 가장 최근 날짜의 회차를 전부 굽는다(BriefDay 주석). 기본은 마감판이고 아침 탭은
 * 페이지 이동 없이 그 자리에서 바뀐다.
 *
 * 여기서도 searchParams를 읽지 않는다. 읽는 순간 매 요청 서버 렌더로 바뀌어 revalidate가
 * 무시된다. `/?s=am`은 브라우저의 인라인 스크립트가 읽는다.
 */
export default async function Home() {
  // 일정 원천이 막혀도 브리핑은 떠야 한다. getMarketCalendar는 원천마다 실패를 삼키지만 한 겹 더 둔다
  const [items, cal] = await Promise.all([getBriefDay(), getMarketCalendar().catch(() => null)]);
  const recent = (await listBriefs(7))
    .filter((b) => b.tradeDate !== items[0]?.brief.tradeDate)
    .slice(0, 6);

  if (!items.length) {
    return (
      <Shell>
        <p className="sec-empty" style={{ padding: "clamp(40px,6vw,72px) 0" }}>
          아직 발행된 브리핑이 없습니다.
        </p>
      </Shell>
    );
  }

  // 이번 주 일정. 지표와 시장 일정만 싣는다(기업 실적, 종목명 없음 — WeekStrip 주석)
  const lead = cal ? <WeekStrip events={cal.events} today={cal.today} /> : null;
  return <BriefDay items={items} basePath="/" recent={recent} lead={lead} />;
}
