import type { Metadata } from "next";
import Shell from "../../components/Shell";
import CalendarView from "../../components/calendar/CalendarView";
import { getFullCalendar } from "../../lib/calendar-sources";

/**
 * 증시 일정. 한국, 미국의 지표 발표, 금리 결정, 만기일, 휴장일, 기업 실적 예상일.
 *
 * 30분마다 다시 굽는다(원천 캐시와 같은 값). searchParams를 읽지 않는다 — 달, 보기, 고른 날은 브라우저 상태다.
 */
export const revalidate = 1800;

const DESCRIPTION = "한국과 미국 증시의 주요 일정을 달력과 목록으로 정리합니다. 투자 권유가 아닙니다.";

export const metadata: Metadata = {
  title: "증시 일정",
  description: DESCRIPTION,
  alternates: { canonical: "/calendar" },
  // 기업 실적 일정에 종목명이 나온다. 종목 브리핑과 같은 선으로 색인하지 않는다. 넓힐지는 운영자가 정한다
  robots: { index: false, follow: false },
  openGraph: { title: "증시 일정", description: DESCRIPTION, url: "/calendar" },
};

export default async function CalendarPage() {
  const data = await getFullCalendar();

  return (
    <Shell width="wide">
      <header className="masthead">
        <h1 className="page-title">증시 일정</h1>
        <p className="page-sub cal-sub">한국과 미국 증시가 보는 발표와 일정입니다. 시각은 모두 한국시간입니다.</p>
      </header>

      {data.fails.length ? (
        <p className="cal-fail" role="status">
          지금 불러오지 못한 항목이 있습니다: {data.fails.join(", ")}. 나머지 일정만 보입니다.
        </p>
      ) : null}

      <CalendarView events={data.events} today={data.today} from={data.from} to={data.to} />

      <p className="cal-note">
        예상 상회, 하회는 발표된 값을 예상치와 견준 사실 표기입니다. 시장 반응은 중요 일정이 발표된 날의 지수 등락을 긍정(+0.5% 이상), 부정(-0.5%
        이하), 중립으로 나눈 것이고 그날 다른 소식의 영향도 섞여 있습니다. 기업 실적 날짜는 지난 발표로 잡은 예상일입니다. 투자 권유가 아닙니다.
      </p>
    </Shell>
  );
}
