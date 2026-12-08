// Import this manually checked batch into the existing admin review queue once.
import postgres from 'postgres';
import { readFile } from 'node:fs/promises';
const files=['../data/collected-shows-2026-12-08.json','../data/collected-shows-2026-12-08-expanded.json','../data/collected-shows-2026-12-08-ticketing.json','../data/collected-shows-2026-12-08-late.json','../data/collected-shows-2026-12-08-small-clubs.json','../data/collected-shows-2026-12-08-christmas.json','../data/collected-shows-2026-12-08-moonbow-hangang.json','../data/collected-shows-2026-12-08-unplugged.json','../data/collected-shows-2026-12-08-relay.json','../data/collected-shows-2026-12-08-aor-entenbach.json','../data/collected-shows-2026-12-08-jazz-theaters.json','../data/collected-shows-2026-12-09-winter-encore.json','../data/collected-shows-2026-12-09-ticket-recheck.json'];
for(const file of files) await importBatch(file);
async function importBatch(file){
const seed=JSON.parse(await readFile(new URL(file,import.meta.url),'utf8'));
const url=process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
if (seed.status !== 'pending' || !seed.batchId || !Array.isArray(seed.events) || !Array.isArray(seed.venues)) throw new Error('Invalid review batch');
const names=new Set(seed.venues.map(v=>v.name));
const keys=new Set();
for(const v of seed.venues) if(!v.name || !v.address || v.lat!==null || v.lng!==null) throw new Error('Invalid venue');
for(const e of seed.events){
  if(!names.has(e.venue) || typeof e.title!=='string' || e.title.length<2 || e.title.length>180 || typeof e.lineup!=='string' || e.lineup.length>1000) throw new Error('Invalid event');
  if(!/^(?:2026-12|2027-01|2027-02)-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(e.startsAt)) throw new Error('Invalid event time');
  const date=new Date(e.startsAt+':00+09:00');
  if(!Number.isFinite(date.valueOf()) || new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(date)!==e.startsAt.slice(0,10)) throw new Error('Invalid calendar date');
  const key=[e.venue,e.startsAt,e.title].join('|');
  if(keys.has(key)) throw new Error('Duplicate event');
  keys.add(key);
  const allowed = {
    '플렉스 3호점':['www.unplugged-lounge.com'],
    '언플러그드 라운지':['www.unplugged-lounge.com'],
    '언플러그드 홍대':['www.unplugged-hongdae.com'],
    '고요의 방':['www.unplugged-hongdae.com'],
    '라이브앤라우드':['www.youtube.com'],
    'KT&G상상마당 홍대':['www.sangsangmadang.com','highjinkx.squarespace.com','ticket.melon.com'],
    '벨르':['velr.co.kr'],
    '롤링홀':['rollinghall.co.kr','www.rollinghall.co.kr','w.rollinghall.co.kr','gimbabrecords2.com'],
    '무신사 개러지':['highjinkx.squarespace.com','gimbabrecords2.com','homecomings.jp','luck-life.com'],
    '얼라이브홀':['facility.ticketlink.co.kr','ticket.melon.com'],
    '프리즘홀':['ticket.melon.com'],
    'AOR':['allofrock.co.kr'],
    '엔텐바흐':['ticket.melon.com'],
    '클럽 에반스':['www.clubevans.com'],
    '구름아래소극장':['ticket.melon.com','nol.yanolja.com'],
    '웨스트브릿지 라이브홀':['nol.yanolja.com','web-gateway.kint5.inpk.io'],
    '살롱문보우':['ticket.melon.com'],
    '스페이스한강':['ticket.melon.com','docs.google.com'],
    '아지토 라이브홀':['ticket.melon.com'],
    '우무지':['www.wumuji.com'],
    '우주정거장':['www.space-culture.co.kr'],
    '프리버드':['www.ticketlink.co.kr'],
    '공상온도':['gongsangondo.moss.sc','joymin.moss.sc'],
    '채널1969':['thisisaboutwiki.moss.sc','ticket.melon.com','docs.google.com'],
    '클럽 빵':['docs.google.com'],
    '베이비돌':['docs.google.com'],
    '무대륙':['docs.google.com'],
    '인피니티클럽':['docs.google.com'],
    '록집':['docs.google.com'],
    '서보아트스페이스 보이드홀':['gogohawk.moss.sc','nol.yanolja.com'],
    '엠피엠지 LOUNGE M.':['nol.yanolja.com'],
    '거거덩 라운지':['daesocalling.moss.sc'],
    '생기스튜디오':['dreamtobe.moss.sc']
  };
  const source=new URL(e.sourceUrl);
  if(source.protocol!=='https:' || source.username || source.password || !allowed[e.venue]?.includes(source.hostname)) throw new Error('Unexpected source');
  if(source.hostname==='docs.google.com' && !/^\/forms\/d\/e\/[A-Za-z0-9_-]+\/viewform$/.test(source.pathname)) throw new Error('Unexpected form path');
  if(source.hostname==='www.youtube.com' && (source.pathname!=='/watch' || !/^[A-Za-z0-9_-]{11}$/.test(source.searchParams.get('v')||''))) throw new Error('Unexpected video URL');
  if(e.ticketUrl){
    const ticket=new URL(e.ticketUrl);
    if(ticket.protocol!=='https:' || ticket.username || ticket.password || ![source.hostname,'ticket.melon.com','ticket.29cm.co.kr','ticket.yes24.com','www.ticketlink.co.kr'].includes(ticket.hostname)) throw new Error('Unexpected ticket URL');
  }
  for(const p of [e.advancePrice,e.doorPrice]) if(p!==null&&(!Number.isSafeInteger(p)||p<0)) throw new Error('Invalid price');
}
const sql=postgres(url,{max:1,idle_timeout:20,connect_timeout:10});
try{
  await sql.begin(async tx=>{
    await tx`CREATE TABLE IF NOT EXISTS verified_seed_batches (batch_key text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    await tx`SELECT pg_advisory_xact_lock(hashtext(${seed.batchId}))`;
    if((await tx`SELECT batch_key FROM verified_seed_batches WHERE batch_key=${seed.batchId}`).length){
      console.log('Review batch already seeded:',seed.batchId);return;
    }
    const ids=new Map();
    for(const v of seed.venues){
      const found=await tx`SELECT id FROM venues WHERE name=${v.name} ORDER BY id LIMIT 1`;
      const id=found.length?found[0].id:(await tx`INSERT INTO venues(name,address) VALUES(${v.name},${v.address}) RETURNING id`)[0].id;
      ids.set(v.name,id);
    }
    let added=0;
    for(const e of seed.events){
      const startsAt=new Date(e.startsAt+':00+09:00').toISOString();
      const result=await tx`INSERT INTO events(venue_id,title,starts_at,advance_price,door_price,ticket_url,source_url,source_name,lineup,summary,poster_url,poster_approved,status)
      VALUES(${ids.get(e.venue)},${e.title},${startsAt},${e.advancePrice},${e.doorPrice},${e.ticketUrl},${e.sourceUrl},${e.sourceName},${e.lineup},${e.reviewNote || ''},NULL,false,'pending')
      ON CONFLICT (venue_id,starts_at,title) DO NOTHING RETURNING id`;
      added+=result.length;
    }
    await tx`INSERT INTO verified_seed_batches(batch_key) VALUES(${seed.batchId})`;
    console.log('Review events inserted:',seed.batchId,added,'/',seed.events.length);
  });
}finally{await sql.end();}

}
