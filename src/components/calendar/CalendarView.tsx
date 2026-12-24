"use client";

import { useEffect, useMemo, useState } from "react";
import {
  COUNTRY_LABEL,
  addDays,
  addMonths,
  daysBetween,
  groupByDate,
  kstParts,
  monthOf,
  monthWeeks,
  type CalEvent,
} from "../../lib/calendar";
import { weekdayKo } from "../../lib/date";
import EventRow from "./EventRow";

/*
 * 증시 일정 화면. 달력과 목록을 한 자리에서 바꿔 본다(시안 B + C, 2026-12-24 사용자 선택).
 *
 * 보기, 달, 고른 날은 주소에 올리지 않는다 — 페이지가 searchParams를 읽으면 ISR이 죽는다(CLAUDE.md).
 * 보기만 localStorage에 남긴다. 처음 오면 넓은 화면은 달력, 휴대폰은 목록이다.
 *
 * 이 파일은 클라이언트 번들이다. calendar-sources.ts(가져오기)를 들여오지 말 것.
 */
type View = "cal" | "list";
const VIEW_KEY = "thebriefing.calendar.view";
const DOW = ["월", "화", "수", "목", "금", "토", "일"];
/** 달력 칸 하나에 제목을 이만큼만 적고 나머지는 "외 N건" */
const CELL_MAX = 3;
/** 목록이 처음 보여 주는 날짜 수 */
const LIST_DAYS = 12;

const md = (date: string) => `${Number(date.slice(5, 7))}.${Number(date.slice(8))}`;
const monthLabel = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;

export default function CalendarView({
  events,
  today: bakedToday,
  from,
  to,
}: {
  events: CalEvent[];
  today: string;
  from: string;
  to: string;
}) {
  const [today, setToday] = useState(bakedToday);
  const [view, setView] = useState<View>("cal");
  const [month, setMonth] = useState(monthOf(bakedToday));
  const [sel, setSel] = useState(bakedToday);
  const [all, setAll] = useState(false);

  // 구운 지 오래된 페이지에서도 "오늘"이 맞게. 저장해 둔 보기가 없으면 폭으로 고른다
  useEffect(() => {
    const now = kstParts(new Date()).date;
    if (now !== bakedToday && now >= from && now <= to) {
      setToday(now);
      setSel(now);
      setMonth(monthOf(now));
    }
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(VIEW_KEY);
    } catch {}
    if (saved === "cal" || saved === "list") setView(saved);
    else if (window.matchMedia("(max-width: 739px)").matches) setView("list");
  }, [bakedToday, from, to]);

  const pick = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };

  const byDate = useMemo(() => groupByDate(events), [events]);
  const first = monthOf(from);
  const last = monthOf(to);

  const upcoming = useMemo(() => events.filter((e) => e.date >= today), [events, today]);
  const hotNext = useMemo(() => upcoming.filter((e) => e.hot).slice(0, 3), [upcoming]);
  const results = useMemo(
    () =>
      events
        .filter((e) => e.actual && e.date <= today && e.date >= addDays(today, -14))
        .reverse()
        .slice(0, 8),
    [events, today],
  );
  const upcomingDays = useMemo(() => [...groupByDate(upcoming)], [upcoming]);

  const selEvents = byDate.get(sel) ?? [];

  return (
    <div className="cal">
      <div className="cal-bar">
        <div className="cal-switch" role="tablist" aria-label="보기">
          {(["cal", "list"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => pick(v)}>
              {v === "cal" ? "달력" : "목록"}
            </button>
          ))}
        </div>
      </div>

      {view === "cal" ? (
        <>
          <div className="cal-monthbar">
            <h2 className="cal-month">{monthLabel(month)}</h2>
            <button type="button" className="cal-textbtn" disabled={month <= first} onClick={() => setMonth(addMonths(month, -1))}>
              이전 달
            </button>
            <button type="button" className="cal-textbtn" disabled={month >= last} onClick={() => setMonth(addMonths(month, 1))}>
              다음 달
            </button>
            {month !== monthOf(today) ? (
              <button
                type="button"
                className="cal-textbtn"
                onClick={() => {
                  setMonth(monthOf(today));
                  setSel(today);
                }}
              >
                오늘로
              </button>
            ) : null}
          </div>

          <div className="cal-grid">
            {DOW.map((d, i) => (
              <div key={d} className="cal-dow" data-weekend={i >= 5 || undefined}>
                {d}
              </div>
            ))}
            {monthWeeks(month)
              .flat()
              .map((date) => {
                // 칸에는 중요 일정을 먼저 적는다. 시각 순으로만 두면 FOMC가 "외 1건" 뒤로 숨는다
                const list = [...(byDate.get(date) ?? [])].sort((a, b) => Number(b.hot) - Number(a.hot));
                const hot = list.some((e) => e.hot);
                return (
                  <button
                    key={date}
                    type="button"
                    className="cal-cell"
                    data-out={monthOf(date) !== month || undefined}
                    data-today={date === today || undefined}
                    aria-pressed={date === sel}
                    aria-label={`${md(date)} ${weekdayKo(date)}요일, 일정 ${list.length}건`}
                    onClick={() => setSel(date)}
                  >
                    <span className="cal-cell-date">
                      <b>{Number(date.slice(8))}</b>
                      {date === today ? <span className="cal-today">오늘</span> : null}
                    </span>
                    {list.slice(0, CELL_MAX).map((e) => (
                      <span key={e.id} className="cal-cell-ev" data-hot={e.hot || undefined}>
                        <span className="cal-cell-c">{COUNTRY_LABEL[e.country]}</span>
                        <span className="cal-cell-t">{e.est ? e.title.replace(" (예상일)", "") : e.title}</span>
                        {e.est ? <span className="cal-cell-c">예상</span> : null}
                        {e.verdict && e.verdict !== "부합" ? (
                          <span className="cal-verdict" data-v={e.verdict}>
                            {e.verdict}
                          </span>
                        ) : null}
                      </span>
                    ))}
                    {list.length > CELL_MAX ? <span className="cal-cell-more">외 {list.length - CELL_MAX}건</span> : null}
                    {/* 휴대폰은 칸이 좁아 제목 대신 건수만 적는다. 중요 일정이 있는 날은 굵게 */}
                    {list.length ? (
                      <span className="cal-cell-n" data-hot={hot || undefined}>
                        {list.length}건
                      </span>
                    ) : null}
                  </button>
                );
              })}
          </div>

          <section className="cal-day" aria-live="polite">
            <h2 className="cal-day-title">
              {md(sel)} {weekdayKo(sel)}요일
              <span>{selEvents.length ? `${selEvents.length}건` : "일정 없음"}</span>
            </h2>
            {selEvents.length ? (
              <ul className="cal-rows">
                {selEvents.map((e) => (
                  <EventRow key={e.id} e={e} />
                ))}
              </ul>
            ) : null}
          </section>
        </>
      ) : (
        <>
          {hotNext.length ? (
            <section className="cal-sec">
              <h2 className="cal-sec-title">다가오는 중요 일정</h2>
              <ol className="cal-dday">
                {hotNext.map((e) => {
                  const n = daysBetween(today, e.date);
                  return (
                    <li key={e.id}>
                      <span className="cal-dday-n">{n === 0 ? "오늘" : `D-${n}`}</span>
                      <span className="cal-dday-t">{e.title}</span>
                      <span className="cal-dday-w">
                        {COUNTRY_LABEL[e.country]}, {md(e.date)} {weekdayKo(e.date)} {e.time ?? ""}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>
          ) : null}

          {results.length ? (
            <section className="cal-sec">
              <h2 className="cal-sec-title">최근 발표 결과</h2>
              <ul className="cal-rows">
                {results.map((e) => (
                  <EventRow key={e.id} e={{ ...e, time: `${md(e.date)} ${weekdayKo(e.date)} ${e.time ?? ""}`.trim() }} />
                ))}
              </ul>
            </section>
          ) : null}

          <section className="cal-sec">
            <h2 className="cal-sec-title">앞으로의 일정</h2>
            {upcomingDays.length ? (
              <>
                {(all ? upcomingDays : upcomingDays.slice(0, LIST_DAYS)).map(([date, list]) => {
                  const n = daysBetween(today, date);
                  return (
                    <div key={date} className="cal-group">
                      <h3 className="cal-group-date">
                        {md(date)} {weekdayKo(date)}요일
                        <span>{n === 0 ? "오늘" : `D-${n}`}</span>
                      </h3>
                      <ul className="cal-rows">
                        {list.map((e) => (
                          <EventRow key={e.id} e={e} />
                        ))}
                      </ul>
                    </div>
                  );
                })}
                {!all && upcomingDays.length > LIST_DAYS ? (
                  <button type="button" className="cal-textbtn cal-more" onClick={() => setAll(true)}>
                    이후 일정 {upcomingDays.length - LIST_DAYS}일치 더 보기
                  </button>
                ) : null}
              </>
            ) : (
              <p className="sec-empty">받아 온 일정이 없습니다.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
