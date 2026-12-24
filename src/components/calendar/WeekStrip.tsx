import Link from "next/link";
import { COUNTRY_LABEL, addDays, groupByDate, weekStart, type CalEvent } from "../../lib/calendar";
import { weekdayKo } from "../../lib/date";

/*
 * 홈(오늘의 브리핑) 안의 "이번 주 증시 일정" (2026-12-24 사용자 지시 "홈에는 간단히 1주일치만").
 *
 * **뉴스 지면 안이다. 기업 실적(종목명)은 넣지 않는다** — 받는 값이 getMarketCalendar()라 애초에 없고,
 * 혹시 섞여 와도 여기서 한 번 더 거른다. 주말에는 다음 주를 보인다.
 * 토요일 칸은 그날 일정이 있을 때만 그린다(금요일 밤 미국 발표가 한국시간 토요일 00시에 걸린다).
 */
const md = (date: string) => `${Number(date.slice(5, 7))}.${Number(date.slice(8))}`;

export default function WeekStrip({ events, today }: { events: CalEvent[]; today: string }) {
  const mon = weekStart(today);
  const byDate = groupByDate(events.filter((e) => e.kind !== "실적"));
  const days = [0, 1, 2, 3, 4, 5].map((i) => addDays(mon, i)).filter((d, i) => i < 5 || byDate.has(d));
  if (!days.some((d) => byDate.has(d))) return null;

  return (
    <section className="wk" aria-label="이번 주 증시 일정">
      <div className="wk-head">
        <h2 className="wk-title">이번 주 증시 일정</h2>
        <span className="wk-range">
          {md(days[0])} ~ {md(days[days.length - 1])}, 한국시간
        </span>
        <Link href="/calendar" className="wk-all">
          전체 일정 보기
        </Link>
      </div>
      <ol className="wk-days" style={{ ["--wk-cols" as string]: days.length }}>
        {days.map((d) => {
          const list = byDate.get(d) ?? [];
          return (
            <li key={d} className="wk-day" data-today={d === today || undefined}>
              <p className="wk-date">
                <b>{weekdayKo(d)}요일</b>
                <span>{md(d)}</span>
                {d === today ? <span className="wk-today">오늘</span> : null}
              </p>
              {list.length ? (
                <ul className="wk-list">
                  {list.map((e) => (
                    <li key={e.id}>
                      <p className="wk-ev" data-hot={e.hot || undefined}>
                        {e.title}
                      </p>
                      <p className="wk-sub">
                        <span>{COUNTRY_LABEL[e.country]}</span>
                        {e.time ? <span>{e.time}</span> : null}
                        {e.actual ? <span>실제 {e.actual}</span> : e.forecast ? <span>예상 {e.forecast}</span> : null}
                        {e.verdict ? (
                          <span className="cal-verdict" data-v={e.verdict}>
                            예상 {e.verdict}
                          </span>
                        ) : null}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="wk-none">일정 없음</p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
