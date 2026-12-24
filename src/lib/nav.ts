/**
 * 사이트 메뉴. 상단 바(데스크톱), 하단 탭 바(휴대폰), 푸터가 같이 읽는다.
 *
 * 2026-11-23 개편: 지면이 둘(뉴스, 종목)이고 나머지는 그 둘의 지난 호다.
 * 그래서 메뉴는 "오늘 읽을 것 둘 + 지난 것 하나" 세 칸이다. 텔레그램은 메뉴가 아니라
 * 구독 버튼이라 따로 그린다(상단 바 오른쪽, 탭 바 네 번째 칸).
 */
export const NAV = [
  { href: "/", label: "오늘의 브리핑", short: "오늘" },
  // 뉴스 브리핑과 별개의 지면이다. 종목은 여기에만 실린다 (src/lib/stocks.ts 머리말)
  { href: "/stocks", label: "종목 브리핑", short: "종목" },
  // 증시 일정(2026-12-24). 지표 발표, 금리 결정, 실적 예상일. 종목명이 나오는 지면이라 뉴스와 별개다 (src/lib/calendar.ts)
  { href: "/calendar", label: "증시 일정", short: "일정" },
  { href: "/archive", label: "지난 브리핑", short: "지난 호" },
] as const;

/** 지금 경로가 그 메뉴에 속하나. 날짜 페이지(`/brief/…`)는 "오늘" 칸이 아니라 지난 호다. */
export function navActive(href: string, path: string): boolean {
  if (href === "/") return path === "/";
  if (href === "/archive") return path.startsWith("/archive") || path.startsWith("/brief/");
  // 포트폴리오 계산기는 종목 브리핑 지면의 도구다(주소만 따로 뒀다, app/portfolio/page.tsx)
  if (href === "/stocks") return path.startsWith("/stocks") || path.startsWith("/portfolio");
  return path.startsWith(href);
}
