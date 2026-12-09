const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const MODULE=process.env.MARKET_QUALITY_JS||path.join(__dirname,'../assets/market-quality.js');
function fresh(){delete require.cache[require.resolve(MODULE)];return require(MODULE);}
const at=Date.parse('2026-10-15T11:30:00+08:00');
function row(changes={}){return{date:'2026-10-14',asOf:'15:00',status:'close',eligibleCount:5100,universeCount:5200,medianReturnPct:-.5,q25ReturnPct:-1.2,q75ReturnPct:.3,totalAmountYuan:1e12,top20AmountYuan:1.2e11,top20SharePct:12,top20Count:20,...changes};}
function payload(series=[row()],changes={}){return{schemaVersion:1,updatedAt:'2026-10-15T09:00:00+08:00',scope:'沪深A股',source:'测试实际交易样本',methodology:'个股涨跌幅中位数；前20只成交额/总成交额',series,...changes};}
function liveFixture(){const stocks=Array.from({length:4100},(_,i)=>({code:'sh'+String(600000+i),lastDate:'2026-10-14',close:10})),quotes=new Map(stocks.map((s,i)=>[s.code,{price:i<2050?9.9004:10.1004,previous:10,returnPct:i<2050?-1:1,volume:100,amountYuan:1e7,date:'2026-10-15',time:'11:30'}]));return{baseline:{schemaVersion:1,updatedAt:'2026-10-14T17:00:00+08:00',asOfDate:'2026-10-14',scope:'沪深A股',stocks},quotes};}
test('median and quartiles interpolate correctly rather than averaging all returns',()=>{const m=fresh();assert.equal(m.quantile([-20,1,2,3,100],.5),2);assert.equal(m.quantile([4,1,3,2],.5),2.5);assert.equal(m.quantile([4,1,3,2],.25),1.75);assert.equal(m.quantile([4,1,3,2],.75),3.25);});
test('median MA5 is a trailing arithmetic average, with no partial windows or zero fill',()=>{
  const m=fresh();
  const dates=['2026-10-09','2026-10-12','2026-10-13','2026-10-14','2026-10-15','2026-10-16'];
  const values=[1,-2,0,3,8,-4].map((medianReturnPct,i)=>row({date:dates[i],medianReturnPct}));
  assert.deepEqual(m.medianMA5(values),[null,null,null,null,2,1]);
  values[0].medianReturnPct=null;
  assert.deepEqual(m.medianMA5(values),[null,null,null,null,null,1]);
  assert.deepEqual(m.medianMA5(values.filter(r=>r.date!=='2026-10-14')),[null,null,null,null,null]);
});
test('verified exchange holidays do not interrupt the MA5 of consecutive sessions',()=>{
  const m=fresh(),session=require('../assets/market-session.js');
  const values=['2026-09-28','2026-09-29','2026-09-30','2026-10-08','2026-10-09'].map(date=>row({date}));
  assert.equal(m.medianMA5(values,at,session).at(-1),-.5);
  assert.equal(m.medianMA5(values,at,null).at(-1),null);
});
test('only the last point may use a current-session live median and the close recomputes it',()=>{
  const m=fresh(),values=['2026-10-09','2026-10-12','2026-10-13','2026-10-14'].map(date=>row({date,medianReturnPct:1}));
  values.push(row({date:'2026-10-15',status:'live',asOf:'11:30',medianReturnPct:-6}));
  assert.equal(m.medianMA5(values,at).at(-1),-.4);
  assert.equal(m.medianMA5(values,Date.parse('2026-10-16T11:30:00+08:00')).at(-1),null);
  values[4]=row({date:'2026-10-15',medianReturnPct:6});
  assert.equal(m.medianMA5(values,at).at(-1),2);
});
test('Top20 ranks by amount and uses the same sample denominator',()=>{const m=fresh(),stocks=Array.from({length:30},(_,i)=>({returnPct:i-15,amountYuan:i+1})),r=m.computeStatistics(stocks);assert.equal(r.top20AmountYuan,410);assert.equal(r.totalAmountYuan,465);assert.equal(r.top20SharePct,410/465*100);assert.equal(r.medianReturnPct,-.5);assert.equal(m.computeStatistics(stocks.slice(0,19)),null);});
test('absent and zero-turnover records never become median zero or concentration zero',()=>{const m=fresh(),stocks=Array.from({length:20},()=>({returnPct:1,amountYuan:10}));assert.equal(m.computeStatistics([...stocks,{returnPct:null,amountYuan:10}]),null);assert.equal(m.computeStatistics([...stocks,{returnPct:0,amountYuan:0}]),null);assert.equal(m.computeStatistics(stocks.map(s=>({...s,amountYuan:Number.MAX_VALUE}))),null);});
test('row rejects future, weekend, preclose and malformed date observations',()=>{const m=fresh();assert.ok(m.normalizeRow(row(),at));for(const r of [row({date:'2026-02-30'}),row({date:'2026-10-17'}),row({date:'2026-10-18'}),row({date:'2026-10-15'}),row({status:'live',asOf:'09:29'}),row({asOf:'14:59'})])assert.equal(m.normalizeRow(r,at),null);});
test('concentration percentages must match amount arithmetic and complete Top20',()=>{const m=fresh();for(const r of [row({top20SharePct:12.1}),row({top20AmountYuan:2e12}),row({top20Count:19}),row({totalAmountYuan:0}),row({medianReturnPct:NaN}),row({eligibleCount:5201}),row({universeCount:3999})])assert.equal(m.normalizeRow(r,at),null);});
test('quartiles must bracket median; absent pair is supported without faking a band',()=>{const m=fresh();assert.equal(m.normalizeRow(row({q25ReturnPct:1}),at),null);assert.equal(m.normalizeRow(row({q75ReturnPct:null}),at),null);const r=m.normalizeRow(row({q25ReturnPct:null,q75ReturnPct:null}),at);assert.equal(r.q25ReturnPct,null);assert.equal(r.q75ReturnPct,null);});
test('external snapshots validate atomically before mutating retained history',()=>{const m=fresh();assert.ok(m.acceptPayload(payload()));const before=JSON.stringify(m.orderedRows());assert.equal(m.acceptPayload(payload([row({date:'2026-10-13'}),row({top20SharePct:99})],{updatedAt:'2026-10-15T09:01:00+08:00'})),false);assert.equal(JSON.stringify(m.orderedRows()),before);});
test('closed data cannot be replaced by a later published intraday point',()=>{const m=fresh();assert.ok(m.acceptPayload(payload()));assert.ok(m.acceptPayload(payload([row({status:'live',asOf:'14:50',medianReturnPct:2,q25ReturnPct:1,q75ReturnPct:3})],{updatedAt:'2026-10-15T09:02:00+08:00'})));assert.equal(m.orderedRows()[0].status,'close');assert.equal(m.orderedRows()[0].medianReturnPct,-.5);});
test('older same-date revisions cannot roll back a corrected close',()=>{const m=fresh();assert.ok(m.acceptPayload(payload([row({medianReturnPct:.1,q75ReturnPct:.3})],{updatedAt:'2026-10-15T09:02:00+08:00'})));assert.ok(m.acceptPayload(payload()));assert.equal(m.orderedRows()[0].medianReturnPct,.1);});
test('closed point supersedes retained live point and history is capped at60 dates',()=>{const m=fresh();assert.ok(m.canReplace({_revision:9,status:'live',asOf:'15:00'},row(),1));const series=[];for(let d=new Date('2026-07-01T00:00:00Z');d.getTime()<Date.parse('2026-10-15T00:00:00Z');d.setUTCDate(d.getUTCDate()+1))if(![0,6].includes(d.getUTCDay()))series.push(row({date:d.toISOString().slice(0,10)}));assert.ok(series.length>60);assert.ok(m.acceptPayload(payload(series)));assert.equal(m.orderedRows().length,60);assert.equal(m.orderedRows().at(-1).date,'2026-10-14');});
test('payload rejects missing scope, timezone and nonchronological series',()=>{const m=fresh();assert.equal(m.acceptPayload(payload(undefined,{scope:'全市场'})),false);assert.equal(m.acceptPayload(payload(undefined,{updatedAt:'2026-10-15T09:00:00'})),false);assert.equal(m.acceptPayload(payload([row(),row({date:'2026-10-13'})])),false);assert.equal(m.orderedRows().length,0);});
test('complete quote pool uses supplied daily return, not rounded recomputation',()=>{const m=fresh(),{baseline,quotes}=liveFixture(),r=m.computeLiveQuotes(baseline,quotes,'2026-10-15','11:30','2026-10-14',at);assert.ok(r);assert.equal(r.medianReturnPct,0);assert.equal(r.q25ReturnPct,-1);assert.equal(r.q75ReturnPct,1);assert.equal(r.eligibleCount,4100);assert.equal(r.top20SharePct,20/4100*100);});
test('one missing stock or amount invalidates the whole live point',()=>{const m=fresh(),{baseline,quotes}=liveFixture();quotes.delete(baseline.stocks[0].code);assert.equal(m.computeLiveQuotes(baseline,quotes,'2026-10-15','11:30','2026-10-14',at),null);const f=liveFixture();delete f.quotes.get(f.baseline.stocks[0].code).amountYuan;assert.equal(m.computeLiveQuotes(f.baseline,f.quotes,'2026-10-15','11:30','2026-10-14',at),null);});
test('explicit suspended stocks are excluded; stale active quote is rejected',()=>{const m=fresh(),f=liveFixture(),q=f.quotes.get(f.baseline.stocks[0].code);q.volume=0;q.amountYuan=0;const r=m.computeLiveQuotes(f.baseline,f.quotes,'2026-10-15','11:30','2026-10-14',at);assert.equal(r.eligibleCount,4099);assert.equal(r.universeCount,4100);q.amountYuan=1;assert.equal(m.computeLiveQuotes(f.baseline,f.quotes,'2026-10-15','11:30','2026-10-14',at),null);});
test('old-dated explicit suspension is excluded before live date checks; stale traded or missing records still fail',()=>{
  const m=fresh(),f=liveFixture(),code=f.baseline.stocks[0].code,q=f.quotes.get(code);
  Object.assign(q,{date:'2026-10-14',time:'15:00',volume:0,amountYuan:0});
  const r=m.computeLiveQuotes(f.baseline,f.quotes,'2026-10-15','11:30','2026-10-14',at);
  assert.equal(r.eligibleCount,4099);assert.equal(r.universeCount,4100);
  q.volume=1;q.amountYuan=1;assert.equal(m.computeLiveQuotes(f.baseline,f.quotes,'2026-10-15','11:30','2026-10-14',at),null);
  f.quotes.delete(code);assert.equal(m.computeLiveQuotes(f.baseline,f.quotes,'2026-10-15','11:30','2026-10-14',at),null);
});
test('live source dates, baselines and quote times must match the actual session',()=>{const m=fresh();for(const mutate of [f=>f.quotes.get(f.baseline.stocks[0].code).date='2026-10-14',f=>f.quotes.get(f.baseline.stocks[0].code).time='11:31',f=>f.baseline.asOfDate='2026-10-13',f=>f.baseline.stocks[1].code=f.baseline.stocks[0].code]){const f=liveFixture();mutate(f);assert.equal(m.computeLiveQuotes(f.baseline,f.quotes,'2026-10-15','11:30','2026-10-14',at),null);}});
