const test=require('node:test'),assert=require('node:assert/strict');
const {compare,sameTime,createClient}=require('../assets/hk-turnover-compare.js');
const today='2026-12-23',prior='2026-12-22';
const series={dates:[prior,today],latestDate:today,vals:[2000,1800],latestVal:1800};
const point=(t,yi)=>t+' 22000 '+Math.round(yi*10000)+' '+(yi*1e8);
const payload=(a,b)=>({code:0,data:{hkHSI:{data:[{date:'20261223',data:a},{date:'20261222',data:b}]}}});
const both=payload([point('1020',502.40679559),point('1030',558)],[point('1020',474.53728581),point('1030',600)]);
const stamp=(t,date=today)=>Date.parse(date+'T'+t+':00+08:00');

test('only common, completed checkpoints; not the latest row, nor yesterday’s final amount',()=>{
  const actual=sameTime(both,today,prior,629);
  assert.equal(actual.pct,5.87);
  assert.match(actual.label,/10:20/);
  assert.match(actual.detail,/502.41.*\n.*474.54/);
  assert.equal(sameTime(both,today,prior,630).pct,-7);
  const partial=payload(['1030 22000 5000000 5000000.1'],[point('1030',500)]);
  assert.equal(sameTime(partial,today,prior,630),null);
  assert.equal(sameTime(both,today,'2026-12-21',630),null);
  assert.equal(sameTime(payload([point('1020',500)],[point('1010',490)]),today,prior,620),null);
  assert.equal(compare(today,prior,100,0),null);
  assert.equal(compare(today,prior,100,100).pct,0);
});

test('visible tab: one request per ten-minute slot; lunch holds noon and errors preserve dated values',async()=>{
  let now=stamp('10:22'),visible=false,calls=0,result;
  const client=createClient({now:()=>now,visible:()=>visible,paint:r=>result=r,fetchJSON:async()=>{
    calls++;
    if(calls===3)throw Error('offline');
    if(calls===4)return payload([point('1200',800)],[point('1200',800)]);
    return both;
  }});
  await client.update(series,true);
  assert.equal(calls,0);
  visible=true;
  await Promise.all([client.refresh(),client.update(series,true),client.refresh()]);
  assert.equal(calls,1);assert.equal(result.pct,5.87);
  now=stamp('10:29');await client.update(series,true);assert.equal(calls,1);
  now=stamp('10:30');await client.refresh();assert.equal(result.pct,-7);
  now=stamp('10:40');await client.refresh();assert.equal(result.minute,630);
  for(const t of ['12:00','12:31','13:00','13:09']){now=stamp(t);await client.refresh();}
  assert.equal(result.minute,720);assert.equal(calls,4);
  now=stamp('13:10');await client.refresh();assert.equal(calls,5);
  assert.equal(result.minute,720);
});

test('closing the market takes precedence over a pending request and uses the previous actual session',async()=>{
  let resolve,result,now=stamp('15:58');
  const client=createClient({now:()=>now,paint:r=>result=r,fetchJSON:()=>new Promise(r=>resolve=r)});
  const pending=client.update(series,true);
  now=stamp('16:10');
  client.update(series,false);
  resolve(both);await pending;
  assert.equal(result.pct,-10);assert.doesNotMatch(result.label,/同期/);
  client.update({dates:['2026-12-24','2026-12-28'],latestDate:'2026-12-28',latestVal:2250,vals:[1500,2250]},false);
  assert.equal(result.pct,50);assert.match(result.detail,/2026-12-24 全天/);
});

test('a half-day auction is not compared with a regular noon or afternoon point',async()=>{
  let now=stamp('12:01','2026-12-24'),result,calls=0;
  const days=['20261228','20261224','20261223'].map(date=>({date,data:[point('1150',700),point('1200',810)]}));
  const client=createClient({now:()=>now,paint:r=>result=r,fetchJSON:async()=>{
    calls++;return {code:0,data:{hkHSI:{data:days}}};
  }});
  await client.update({dates:[today,'2026-12-24'],latestDate:'2026-12-24'},true);
  assert.equal(result.minute,710);
  now=stamp('13:20','2026-12-28');
  await client.update({dates:['2026-12-24','2026-12-28'],latestDate:'2026-12-28'},true);
  assert.equal(result.minute,710);
  now=stamp('13:40','2026-12-28');await client.refresh();assert.equal(calls,2);
});
