const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {parse,describe,createClient}=require('../assets/market-industry-leaders.js');
const session=require('../assets/market-session.js'),state=ts=>session.marketState('A',ts);
const time=(day,clock)=>Date.parse(`${day}T${clock}:00+08:00`);
const d='2026-12-02',y='2026-12-01',open=time(d,'10:30');
function page(ts,changes=[2.3,4.67,1.29]){
  return {rc:0,data:{diff:changes.map((f3,i)=>({f3,f12:'BK'+(1000+i),f14:['汽车零部件','小金属','酒店餐饮'][i],f124:ts/1000}))}};
}
test('uses the provider percentages and sorts unique dated industry rows',()=>{
  const data=parse(page(open),open,state);
  assert.equal(data.quoteTs,open);
  assert.deepEqual(data.rows.map(r=>[r.name,r.pct]),[['小金属',4.67],['汽车零部件',2.3],['酒店餐饮',1.29]]);
  assert.equal(describe(data,open,state),'12/02 10:30');
});
test('does not invent percentages or accept mixed trading dates, auction-only, or weekend stamps',()=>{
  for(const payload of [page(open,[2,'-',1]),page(open+120000),page(time(d,'09:21')),page(time('2026-11-29','15:00'))]){
    assert.equal(parse(payload,open,state),null);
  }
  const mixed=page(open);mixed.data.diff[0].f124=time(y,'15:01')/1000;
  assert.equal(parse(mixed,open,state),null);
  const duplicate=page(open);duplicate.data.diff[1].f12=duplicate.data.diff[0].f12;
  assert.equal(parse(duplicate,open,state),null);
});
test('labels previous session before opening and after opening; only a closing-time point can say 收盘',()=>{
  const prior=parse(page(time(y,'15:03')),open,state);
  assert.match(describe(prior,time(d,'09:22'),state),/12\/01 15:03 · 尚未开盘/);
  assert.match(describe(prior,open,state),/12\/01 15:03 · 今日待更新/);
  assert.match(describe(prior,time('2026-12-05','10:30'),state),/12\/01 15:03 · 休市/);
  assert.match(describe(parse(page(open),open,state),time(d,'15:11'),state),/待更新/);
  assert.match(describe(parse(page(time(d,'15:01')),time(d,'15:11'),state),time(d,'15:11'),state),/收盘/);
});
test('single-flight refresh, fallback past a stale source and preserve a good ranking across failures',async()=>{
  const prior=parse(page(time(y,'15:03')),open,state);
  let now=open,calls=[],broken=false,saved=JSON.stringify(prior.rows),renders=[];
  const c=createClient({now:()=>now,state,storage:{getItem:()=>saved,setItem:(_,v)=>saved=v},render:(data,caption)=>renders.push({data,caption}),getJSON:async url=>{
    calls.push(url);if(broken)throw Error('offline');
    return url.includes('emdatah5')?page(time(y,'15:03')):page(open);
  }});
  const first=c.refresh(),second=c.refresh();assert.equal(first,second);
  assert.equal((await first).quoteTs,open);
  assert.equal(calls.length,2);
  assert.ok(calls.every(url=>new URL(url).searchParams.get('fs')==='m:90+s:4'));
  assert.equal(renders[0].data.quoteTs,prior.quoteTs);
  assert.equal(renders.at(-1).data.quoteTs,open);
  await c.refresh();assert.equal(calls.length,2);
  now+=61000;broken=true;
  assert.equal((await c.refresh()).quoteTs,open);
  assert.equal(calls.length,5);
  assert.equal(JSON.parse(saved)[0].quoteTs,open);
});
test('the ranking is scoped to the total cap card and shares its existing refresh path',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  const card=html.slice(html.indexOf('id="marketTotalCapCard"'),html.indexOf('id="kSsePeDate"'));
  assert.match(card,/id="marketIndustryLeadersList"/);
  assert.match(html,/async function fetchMacroKpis\(force=false\)\{[\s\S]{0,340}MarketIndustryLeaders\?\.refresh\(\)/);
  assert.match(html,/if\(tab==='t0'\)globalThis\.MarketIndustryLeaders\?\.refresh\(\)/);
  assert.match(html,/if\(manual\)globalThis\.MarketIndustryLeaders\?\.refresh\(true\)/);
});
