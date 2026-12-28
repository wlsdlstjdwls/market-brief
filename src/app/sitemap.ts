import type { MetadataRoute } from "next";
import { listBriefs } from "../lib/queries";
import { SITE_URL } from "../lib/site";

/** 브리핑이 하루 두 번 늘어난다. 색인이 그만큼 자주 갱신돼야 한다. */
// 주기 재생성을 끈다(2026-12-28). 검색 로봇, RSS 리더가 하루 종일 재생성을 일으켜 Neon을 깨웠다.
// 내용이 바뀌면 워크플로가 /api/revalidate로 버린다. 손으로 적재했으면 그 라우트를 손으로 부른다
export const revalidate = false;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  /*
   * DB가 막히면 던진다(2026-12-28). 빈 목록을 구우면 멀쩡한 옛 사이트맵을 덮는다.
   * DB 설정이 아예 없는 빌드에서는 listBriefs가 빈 배열을 준다.
   */
  let briefs: Array<{ tradeDate: string }> = [];
  briefs = await listBriefs(500);

  const latest = briefs[0]?.tradeDate;


  return [
    {
      url: `${SITE_URL}/`,
      lastModified: latest ? new Date(`${latest}T00:00:00+09:00`) : new Date(),
      changeFrequency: "daily",
      priority: 1,
    },
    {
      url: `${SITE_URL}/archive`,
      lastModified: latest ? new Date(`${latest}T00:00:00+09:00`) : new Date(),
      changeFrequency: "daily",
      priority: 0.6,
    },
    {
      // 거의 안 바뀌지만 색인에는 있어야 한다 — 법정 고지라 검색으로도 닿아야 하는 지면이다
      url: `${SITE_URL}/privacy`,
      changeFrequency: "yearly",
      priority: 0.2,
    },
    ...briefs.map((b) => ({
      url: `${SITE_URL}/brief/${b.tradeDate}`,
      lastModified: new Date(`${b.tradeDate}T00:00:00+09:00`),
      changeFrequency: "monthly" as const,
      priority: 0.8,
    })),
  ];
}
