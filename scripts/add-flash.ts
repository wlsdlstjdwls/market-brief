/**
 * 중간 브리핑 자리 만들기 (1회성, 2026-12-04). 아무것도 지우지 않는다. 여러 번 돌려도 안전하다.
 *
 *   1) brief_session 열거형에 mid1, mid2, mid3을 더한다
 *   2) flash_event 표를 만든다 (발동 기록, src/db/schema.ts 주석 참고)
 *
 * `npm run db:push`를 쓰지 않는 이유는 기존과 같다(원격에 남은 옛 표를 DROP하려 든다).
 *
 *   npx tsx --env-file=.env.local scripts/add-flash.ts
 */
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL이 없습니다. --env-file=.env.local 을 붙이세요.");
  process.exit(1);
}
const sql = neon(url);

// ADD VALUE는 트랜잭션 안에서 못 돈다. neon HTTP는 문장마다 따로 커밋하므로 괜찮다.
for (const v of ["mid1", "mid2", "mid3"]) {
  await sql.query(`ALTER TYPE brief_session ADD VALUE IF NOT EXISTS '${v}'`);
}

await sql`
  CREATE TABLE IF NOT EXISTS flash_event (
    id serial PRIMARY KEY,
    trade_date date NOT NULL,
    seq integer NOT NULL,
    run_id varchar(32) NOT NULL,
    fired_at timestamptz NOT NULL DEFAULT now(),
    triggers jsonb NOT NULL,
    status varchar(16) NOT NULL DEFAULT 'fired',
    session_url text,
    error text,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`;
await sql`
  CREATE UNIQUE INDEX IF NOT EXISTS flash_event_trade_date_seq_key
    ON flash_event (trade_date, seq)`;

const e = await sql`SELECT unnest(enum_range(NULL::brief_session))::text AS v`;
console.log(`✓ brief_session = ${e.map((r) => r.v).join(", ")}`);
console.log("✓ flash_event 준비 완료");
