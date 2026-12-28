import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import StockWeekView from "../../../../components/StockWeekView";
import { getWeek, listWeeks } from "../../../../lib/stock-queries";

/** 지난 회차는 다시 안 바뀐다. 재적재했을 때만 갱신되면 된다 */
// 주기 재생성을 끈다(2026-12-28). 검색 로봇, RSS 리더가 하루 종일 재생성을 일으켜 Neon을 깨웠다.
// 내용이 바뀌면 워크플로가 /api/revalidate로 버린다. 손으로 적재했으면 그 라우트를 손으로 부른다
export const revalidate = false;

type Params = { params: Promise<{ date: string }> };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 빈 목록이라도 있어야 ISR로 돈다. 없으면 매 요청 서버 렌더가 된다.
 * 지난 회차는 첫 요청이 그리고 그 결과를 캐시한다.
 */
export function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { date } = await params;
  return {
    title: `${date} 종목 브리핑`,
    alternates: { canonical: `/stocks/w/${date}` },
    robots: { index: false, follow: false },
  };
}

export default async function StockWeekPage({ params }: Params) {
  const { date } = await params;
  if (!DATE_RE.test(date)) notFound();

  const [week, weeks] = await Promise.all([getWeek(date), listWeeks()]);
  if (!week) notFound();
  // 최신 회차는 주소를 하나로 모은다
  if (weeks[0] === date) redirect("/stocks");

  return <StockWeekView week={week} weeks={weeks} />;
}
