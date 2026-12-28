import type { Metadata } from "next";
import Shell from "../../components/Shell";
import PortfolioCalc from "../../components/stocks/PortfolioCalc";
import StockPageChrome from "../../components/stocks/StockPageChrome";
import { getPortfolioAssets } from "../../lib/stock-queries";

/**
 * 포트폴리오 계산기 (2026-11-30 사용자 지시). 종목 브리핑 지면의 도구다.
 *
 * `/stocks/portfolio`에 두지 않은 이유: 목록에서 `/stocks/{한 단어}`로 가는 클라이언트 이동은
 * `@modal/(.)[code]`가 가로채 종목 팝업으로 연다. 계산기가 팝업 자리에서 404가 된다.
 * 그래서 최상위 주소에 두고 `.stk-page`(종목 지면 글자 토큰)만 같이 씌운다.
 *
 * 색인하지 않는다(종목 브리핑과 같은 선). robots.ts에도 막아 두었다.
 * 페이지는 회차 숫자만 굽고(ISR), 입력과 계산은 전부 브라우저에서 한다.
 */
// 적재, 공시 갱신 워크플로가 /api/revalidate?scope=stocks로 바로 띄운다(Neon 컴퓨트 한도, 2026-12-28)
export const revalidate = false;

const DESCRIPTION = "ISA, 연금저축, 일반계좌에 직접 고른 종목과 ETF로 배당금, 평가액, 세금을 계산합니다.";

export const metadata: Metadata = {
  title: "포트폴리오 계산기",
  description: DESCRIPTION,
  alternates: { canonical: "/portfolio" },
  robots: { index: false, follow: false },
};

export default async function PortfolioPage() {
  const data = await getPortfolioAssets();
  return (
    <div className="stk-page">
      <Shell width="wide">
        <header className="masthead stx-masthead">
          <div className="masthead-row">
            <h1 className="page-title">포트폴리오 계산기</h1>
          </div>
          <p className="pf-lead">
            계좌마다 넣을 돈과 종목, 비중을 직접 정하면 배당금, 평가액, 세금, 세액공제를 계산합니다. 종목 브리핑에 실린 종목과 ETF{" "}
            {data ? `${data.assets.length}개` : ""} 중에서 고를 수 있습니다.
          </p>
        </header>
        {data ? (
          <PortfolioCalc assets={data.assets} runDate={data.runDate} />
        ) : (
          <p className="sec-empty">종목 브리핑 회차가 아직 없어 계산기를 열 수 없습니다.</p>
        )}
      </Shell>
      <StockPageChrome />
    </div>
  );
}
