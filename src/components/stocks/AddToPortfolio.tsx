"use client";

/**
 * 종목, ETF 상세의 "계산기에 담기" (2026-11-30). 코드를 브라우저에 맡기고 계산기로 간다.
 * 계산기(`PortfolioCalc`)가 화면이 뜰 때 꺼내 일반계좌에 담는다. 서버로는 아무것도 안 보낸다.
 */
import { useRouter } from "next/navigation";
import { ADD_KEY } from "./PortfolioCalc";

export default function AddToPortfolio({ code }: { code: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className="pf-addbtn"
      onClick={() => {
        try {
          localStorage.setItem(ADD_KEY, code);
        } catch {
          /* 저장소가 막혀 있으면 빈 계산기로 간다 */
        }
        router.push("/portfolio");
      }}
    >
      계산기에 담기
    </button>
  );
}
