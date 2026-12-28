import type { Metadata } from "next";
import Shell from "../../components/Shell";
import ArchiveList from "../../components/archive/ArchiveList";
import { listBriefs } from "../../lib/queries";

// 새 회차는 적재 워크플로가 /api/revalidate로 바로 띄운다. 주기는 그물일 뿐이라 길게 둔다(Neon 컴퓨트 한도, 2026-12-28)
export const revalidate = 3600;
export const metadata: Metadata = { title: "지난 브리핑" };

export default async function Archive() {
  const briefs = await listBriefs(500);

  return (
    <Shell>
      <header className="masthead">
        <h1 className="page-title">지난 브리핑</h1>
      </header>
      <ArchiveList
        items={briefs.map((b) => ({ tradeDate: b.tradeDate, headline: b.headline, sessions: b.sessions }))}
      />
    </Shell>
  );
}
