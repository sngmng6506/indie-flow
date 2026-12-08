// Import this manually checked batch into the existing admin review queue once.
import postgres from 'postgres';
import { readFile } from 'node:fs/promises';
const seed=JSON.parse(await readFile(new URL('../data/collected-shows-2026-12-08.json',import.meta.url),'utf8'));
const url=process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
if (seed.status !== 'pending' || !seed.batchId || !Array.isArray(seed.events) || !Array.isArray(seed.venues)) throw new Error('Invalid review batch');
const names=new Set(seed.venues.map(v=>v.name));
const keys=new Set();
for(const v of seed.venues) if(!v.name || !v.address || v.lat!==null || v.lng!==null) throw new Error('Invalid venue');
for(const e of seed.events){
  if(!names.has(e.venue) || typeof e.title!=='string' || e.title.length<2 || e.title.length>180 || typeof e.lineup!=='string' || e.lineup.length>1000) throw new Error('Invalid event');
  if(!/^2026-12-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(e.startsAt)) throw new Error('Invalid event time');
  const date=new Date(e.startsAt+':00+09:00');
  if(!Number.isFinite(date.valueOf()) || new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(date)!==e.startsAt.slice(0,10)) throw new Error('Invalid calendar date');
  const key=[e.venue,e.startsAt,e.title].join('|');
  if(keys.has(key)) throw new Error('Duplicate event');
  keys.add(key);
  for(const raw of [e.sourceUrl,e.ticketUrl]){
    const u=new URL(raw);
    if(u.origin!=='https://www.unplugged-lounge.com'||!u.pathname.startsWith('/performances/')) throw new Error('Unexpected source');
  }
  for(const p of [e.advancePrice,e.doorPrice]) if(p!==null&&(!Number.isSafeInteger(p)||p<0)) throw new Error('Invalid price');
}
const sql=postgres(url,{max:1,idle_timeout:20,connect_timeout:10});
try{
  await sql.begin(async tx=>{
    await tx`CREATE TABLE IF NOT EXISTS verified_seed_batches (batch_key text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    await tx`SELECT pg_advisory_xact_lock(hashtext(${seed.batchId}))`;
    if((await tx`SELECT batch_key FROM verified_seed_batches WHERE batch_key=${seed.batchId}`).length){
      console.log('December 8 review batch already seeded:',seed.batchId);return;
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
      VALUES(${ids.get(e.venue)},${e.title},${startsAt},${e.advancePrice},${e.doorPrice},${e.ticketUrl},${e.sourceUrl},${e.sourceName},${e.lineup},'',NULL,false,'pending')
      ON CONFLICT (venue_id,starts_at,title) DO NOTHING RETURNING id`;
      added+=result.length;
    }
    await tx`INSERT INTO verified_seed_batches(batch_key) VALUES(${seed.batchId})`;
    console.log('December 8 review events inserted:',added,'/',seed.events.length);
  });
}finally{await sql.end();}
