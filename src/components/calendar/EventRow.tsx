import Link from "next/link";
import { COUNTRY_LABEL, type CalEvent } from "../../lib/calendar";

/*
 * 일정 한 줄. 달력의 그날 상세와 목록이 같이 쓴다(서버, 클라이언트 양쪽에서 그려진다).
 *
 * 색은 "예상 상회(빨강) / 하회(파랑)" 글자에만 쓴다(2026-12-24 사용자 지시, "색이 요란해 눈 아프다").
 * 나라는 회색 글자, 중요 일정은 굵은 제목과 작은 "중요" 배지 하나다.
 */
export default function EventRow({ e }: { e: CalEvent }) {
  const hasNums = e.actual || e.forecast || e.previous;
  return (
    <li className="cal-row">
      <div className="cal-row-when">
        <span className="cal-row-c">{COUNTRY_LABEL[e.country]}</span>
        <span className="cal-row-time">{e.time ?? (e.est ? "예상일" : "종일")}</span>
      </div>
      <div className="cal-row-main">
        <p className="cal-row-title" data-hot={e.hot || undefined}>
          {e.href ? (
            <Link href={e.href} className="cal-row-link">
              {e.title}
            </Link>
          ) : (
            e.title
          )}
          {e.hot ? <span className="cal-hot">중요</span> : null}
        </p>
        <p className="cal-row-desc">{e.desc}</p>
        {hasNums ? (
          <p className="cal-row-nums">
            {e.actual ? (
              <span>
                실제 <b>{e.actual}</b>
              </span>
            ) : null}
            {e.forecast ? <span>예상 {e.forecast}</span> : null}
            {e.previous ? <span>이전 {e.previous}</span> : null}
            {e.verdict ? (
              <span className="cal-verdict" data-v={e.verdict}>
                예상 {e.verdict}
              </span>
            ) : null}
          </p>
        ) : null}
        {e.reaction ? (
          <p className="cal-row-react">
            시장 반응 <b>{e.reaction.tone}</b>
            <span>{e.reaction.basis}</span>
          </p>
        ) : null}
      </div>
    </li>
  );
}
