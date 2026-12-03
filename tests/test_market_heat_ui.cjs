const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const filePath=require('node:path');
const session=require('../assets/market-session.js');
const path=process.env.MARKET_HEAT_UI||(fs.existsSync(filePath.join(__dirname,'../assets/market-heat.js'))?filePath.join(__dirname,'../assets/market-heat.js'):'/private/tmp/market-heat-ui.js');
const modelPath=process.env.MARKET_HEAT_MODEL||(fs.existsSync(filePath.join(__dirname,'../assets/market-heat-engine.js'))?filePath.join(__dirname,'../assets/market-heat-engine.js'):'/private/tmp/market-heat-engine.js');
const NOW=Date.parse('2026-10-15T02:00:00Z');
const WEIGHTS={ma20:8,ma60:4,ma120:3,advanceRatio:8,newHighLowBalance:6,limitBalance:6,medianReturn:20,amountRatio20:20,concentration:5,drawdown:10,margin5d:5,etf5d:5};
function engine(canonical=false){const context={console,Date,Map,Set,Number,Math,JSON,String,Array,RegExp};context.globalThis=context;if(canonical)vm.runInNewContext(fs.readFileSync(modelPath,'utf8'),context);context.module={exports:{}};vm.runInNewContext(fs.readFileSync(path,'utf8'),context);return context.module.exports;}
function valueForScore(id,score){if(['ma20','ma60','ma120','advanceRatio'].includes(id))return score;if(id==='newHighLowBalance')return(score-50)/10;if(id==='limitBalance')return(score-50)/25;if(['medianReturn','margin5d','etf5d'].includes(id))return(score-50)/50*3;if(id==='amountRatio20')return score/100+.5;if(id==='concentration')return 5+score/100*15;if(id==='drawdown')return score/5-20;}
function row(date='2026-10-14',score=50){return{date,asOf:'15:00',status:'close',score,coveragePct:100,components:Object.entries(WEIGHTS).map(([id,weight])=>({id,label:id,weight,value:valueForScore(id,score),unit:'%',score,contribution:weight*score/100,available:true,sourceDate:['margin5d','etf5d'].includes(id)?'2026-10-13':date,availableOn:date,reason:'',formula:'example'}))};}
function payload(series=[row()]){return{schemaVersion:1,modelVersion:'2026-10-15-v1',updatedAt:'2026-10-14T15:30:00+08:00',scope:'沪深A股',source:'verified source',methodology:'fixed weighted model',series};}
function unavailable(r,ids){for(const id of ids){const c=r.components.find(v=>v.id===id);r.coveragePct-=c.weight;c.available=false;c.score=null;c.contribution=null;c.value=null;c.sourceDate=null;c.availableOn=null;c.reason='not disclosed';}r.score=r.coveragePct>=85?50:null;return r;}
test('accepts the exact weighted model and displays five group totals',()=>{const api=engine(),r=api.normalizeRow(row(),NOW);assert.ok(r);const groups=api.grouped(r);assert.deepEqual(JSON.parse(JSON.stringify(groups.map(v=>v.weight))),[35,20,25,10,10]);assert.ok(Math.abs(groups.reduce((sum,v)=>sum+v.contribution,0)-50)<1e-9);});
test('rejects tampered score, contribution or model weights',()=>{const api=engine();for(const mutate of [r=>r.score=67,r=>r.components[0].contribution=9,r=>{r.components[0].weight=9;r.components[1].weight=3;},r=>r.components[0].id='unknown']){const r=row();mutate(r);assert.equal(api.normalizeRow(r,NOW),null);}});
test('normalizes available noncore components without treating missing as zero',()=>{const api=engine(),r=unavailable(row(),['margin5d','etf5d']);assert.equal(r.coveragePct,90);const valid=api.normalizeRow(r,NOW);assert.ok(valid);assert.equal(valid.score,50);assert.ok(Math.abs(api.grouped(valid).reduce((sum,v)=>sum+(v.contribution||0),0)-50)<1e-9);});
test('requires 85 percent coverage and every core component',()=>{const api=engine();for(const ids of [['margin5d','etf5d','concentration','ma120'],['ma20'],['ma60'],['medianReturn'],['amountRatio20'],['drawdown']]){const r=unavailable(row(),ids);r.score=50;assert.equal(api.normalizeRow(r,NOW),null);r.score=null;assert.ok(api.normalizeRow(r,NOW));}});
test('keeps a missing total null and rejects nonfinite values',()=>{const api=engine(),r=unavailable(row(),['medianReturn']);assert.ok(api.normalizeRow(r,NOW));assert.equal(api.normalizeRow({...row(),score:NaN},NOW),null);const invalid=row();invalid.components[0].value=Infinity;assert.equal(api.normalizeRow(invalid,NOW),null);});
test('requires dated availability and strictly lagged financing and ETF disclosures',()=>{const api=engine();for(const mutate of [r=>r.components[0].availableOn='2026-10-15',r=>r.components[0].sourceDate='2026-10-15',r=>r.components[0].availableOn=null,r=>r.components.find(v=>v.id==='etf5d').sourceDate=r.date,r=>r.components.find(v=>v.id==='margin5d').sourceDate=r.date]){const r=row();mutate(r);assert.equal(api.normalizeRow(r,NOW),null);}});
test('accepts completed closing rows only and disallows early closing claims',()=>{const api=engine();assert.equal(api.normalizeRow({...row(),asOf:'11:30',status:'live'},NOW),null);assert.equal(api.normalizeRow(row('2026-10-15'),NOW),null);const p=payload();p.updatedAt='2026-10-14T14:56:00+08:00';assert.equal(api.normalizePayload(p,NOW),null);});
test('stages entire payload before any mutation',()=>{const api=engine(),initial=payload();assert.equal(api.acceptPayload(initial,{now:NOW,persist:false}),true);const bad=payload([row('2026-10-13',60),row('2026-10-14',70)]);bad.series[1].components[0].contribution=NaN;bad.updatedAt='2026-10-14T16:00:00+08:00';assert.equal(api.acceptPayload(bad,{now:NOW,persist:false}),false);assert.equal(api.orderedRows().length,1);assert.equal(api.orderedRows()[0].score,50);});
test('same date cannot regress to an older revision',()=>{const api=engine(),fresh=payload([row('2026-10-14',60)]);fresh.updatedAt='2026-10-14T16:00:00+08:00';assert.equal(api.acceptPayload(fresh,{now:NOW,persist:false}),true);assert.equal(api.acceptPayload(payload(),{now:NOW,persist:false}),true);assert.equal(api.orderedRows()[0].score,60);});
test('a later mirror cannot replace an existing score with an unavailable value',()=>{
  const api=engine();assert.ok(api.acceptPayload(payload(),{now:NOW,persist:false}));
  const gap=payload([unavailable(row(),['medianReturn'])]);gap.updatedAt='2026-10-14T16:30:00+08:00';
  assert.ok(api.acceptPayload(gap,{now:NOW,persist:false}));assert.equal(api.orderedRows()[0].score,50);
});
test('provisional scores require dated provenance and cannot displace official same-day scores',()=>{
  const api=engine(true),provisional={...row('2026-10-14',60),qualityBasis:'provisional_close',universeAsOf:'2026-10-13'};
  for(const value of [undefined,'2026-10-15','2026-09-13'])assert.equal(api.normalizeRow({...provisional,universeAsOf:value},NOW),null);
  assert.equal(api.normalizeRow({...provisional,qualityBasis:'intraday'},NOW),null);
  const snapshot=payload([provisional]);snapshot.updatedAt='2026-10-14T16:30:00+08:00';
  assert.ok(api.acceptPayload(snapshot,{now:NOW,persist:false}));assert.equal(api.orderedRows()[0].qualityBasis,'provisional_close');
  const official=payload([row('2026-10-14',55)]);assert.ok(api.acceptPayload(official,{now:NOW,persist:false}));
  assert.equal(api.orderedRows()[0].qualityBasis,undefined);assert.equal(api.orderedRows()[0].score,55);
  snapshot.updatedAt='2026-10-15T09:30:00+08:00';assert.ok(api.acceptPayload(snapshot,{now:NOW,persist:false}));
  assert.equal(api.orderedRows()[0].score,55);
});

const beijing=(day,time)=>Date.parse(day+'T'+time+':00+08:00');
function closePayload(date,updatedAt=beijing(date,'16:00')){const p=payload([row(date)]);p.updatedAt=new Date(updatedAt).toISOString();return p;}
function browser(initial=beijing('2026-12-03','10:00'),get=()=>{throw Error('Unexpected fetch');}){
  let time=initial;const elements=new Map(),storage=new Map();
  class LocalDate extends Date{static now(){return time;}}
  const document={readyState:'loading',hidden:false,addEventListener(){},getElementById(id){
    if(id==='cMarketHeat'||id==='marketHeatCard'||id==='marketHeatPointer')return null;
    if(!elements.has(id))elements.set(id,{textContent:'',classList:{contains:()=>id==='t0'}});
    return elements.get(id);
  }};
  const context={console,Date:LocalDate,Map,Set,Number,Math,JSON,String,Array,RegExp,PortfolioMarketSession:session,document,module:{exports:{}},
    _idxFetch:get,localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)}};
  context.globalThis=context;vm.runInNewContext(fs.readFileSync(path,'utf8'),context);
  return{api:context.module.exports,refresh:context.refreshMarketHeat,advance:ms=>{time+=ms;},text:id=>document.getElementById(id).textContent};
}
test('verified calendar picks the expected close before and after the bell and on exchange holidays',()=>{
  const api=engine();
  for(const [date,time,expected] of [['2026-12-03','14:59','2026-12-02'],['2026-12-03','15:00','2026-12-03'],['2026-12-05','10:00','2026-12-04'],['2026-10-07','15:00','2026-09-30']])assert.equal(api.expectedClose(beijing(date,time),session),expected);
  assert.equal(api.expectedClose(beijing('2026-12-03','15:00'),{marketState:()=>({calendarKnown:false})}),null);
});
test('a freshly issued stale heartbeat cannot pretend the last score is current',()=>{
  const view=browser(),stale=closePayload('2026-12-01',beijing('2026-12-03','09:39'));
  stale.refreshStatus={mode:'close_only',targetDate:'2026-12-01',latestClosedDate:'2026-12-01',pending:false,blockedBy:[]};
  assert.ok(view.api.acceptPayload(stale));assert.equal(view.text('marketHeatScore'),'50.0');
  assert.match(view.text('marketHeatDate'),/2026-12-01.*待更新至 12-02/);
  assert.match(view.text('marketHeatCoverage'),/等待 2026-12-02 的收盘数据核验完成/);
  const current=closePayload('2026-12-02');Object.assign(current.series[0],{qualityBasis:'provisional_close',universeAsOf:'2026-12-01'});
  assert.ok(view.api.acceptPayload(current));assert.match(view.text('marketHeatDate'),/2026-12-02.*快照待校准/);assert.doesNotMatch(view.text('marketHeatDate'),/待更新至/);
  assert.match(view.text('marketHeatFooter'),/2026-12-01 的已核验股票清单/);
  const old=closePayload('2026-12-02',beijing('2026-12-02','20:00'));assert.ok(view.api.acceptPayload(old));assert.doesNotMatch(view.text('marketHeatDate'),/待校准/);
});
test('a later day without enough inputs stays a chart gap, not the headline score',()=>{
  const view=browser(),p=closePayload('2026-12-02');
  p.series=[row('2026-12-01'),unavailable(row('2026-12-02'),['medianReturn'])];assert.ok(view.api.acceptPayload(p));
  assert.match(view.text('marketHeatDate'),/2026-12-01.*待更新至 12-02/);assert.equal(view.text('marketHeatScore'),'50.0');
  assert.match(view.text('marketHeatRange'),/至 2026-12-02 · 热度数据不足的日期留空/);
});
test('the active heat card retries an overdue close after one minute then returns to normal cadence',async()=>{
  const initial=beijing('2026-12-03','10:00'),stale=closePayload('2026-12-01'),current=closePayload('2026-12-02');
  let next=stale,calls=0,benchmarkCalls=0;
  const view=browser(initial,async url=>{if(url.includes('_csi300')){benchmarkCalls++;return indexPayload();}calls++;return next;});
  await view.refresh();assert.equal(calls,2);assert.equal(benchmarkCalls,2);
  next=current;view.advance(30_000);await view.refresh();assert.equal(calls,2);
  view.advance(30_000);await view.refresh();assert.equal(calls,4);assert.match(view.text('marketHeatDate'),/2026-12-02/);
  view.advance(60_000);await view.refresh();assert.equal(calls,4);assert.equal(benchmarkCalls,2);
});
test('payload rejects duplicate or unsorted days and requires an explicit time zone',()=>{const api=engine();assert.equal(api.normalizePayload(payload([row(),row()]),NOW),null);assert.equal(api.normalizePayload(payload([row(),row('2026-10-13')]),NOW),null);const p=payload();p.updatedAt='2026-10-14T16:00:00';assert.equal(api.normalizePayload(p,NOW),null);});
test('zone boundaries are thermal labels without buy or sell signals',()=>{const api=engine();assert.equal(api.zone(0).label,'低温');assert.equal(api.zone(20).label,'偏冷');assert.equal(api.zone(40).label,'适中');assert.equal(api.zone(60).label,'偏热');assert.equal(api.zone(80).label,'高温');assert.equal(api.zone(100).label,'高温');});
test('uses the canonical model to reject a score inconsistent with raw inputs',()=>{const api=engine(true),p=payload();assert.ok(api.normalizePayload(p,NOW));p.series[0].components.find(item=>item.id==='medianReturn').value=3;assert.equal(api.normalizePayload(p,NOW),null);const staleVersion=payload();staleVersion.modelVersion='old';assert.equal(api.normalizePayload(staleVersion,NOW),null);});

function indexPayload(series=[{date:'2026-10-12',close:4203.17},{date:'2026-10-14',close:4175.72}]){
  return{schemaVersion:1,symbol:'000300',updatedAt:'2026-10-14T16:00:00+08:00',series};
}
test('CSI 300 matches the heat series by exact date without interpolating gaps',()=>{
  const api=engine(),dates=['2026-10-12','2026-10-13','2026-10-14'].map(date=>({date}));
  const plain=x=>JSON.parse(JSON.stringify(x));
  assert.deepEqual(plain(api.benchmarkValues(dates)),[null,null,null]);
  assert.equal(api.acceptBenchmark(indexPayload(),{now:NOW,persist:false}),true);
  assert.deepEqual(plain(api.benchmarkValues(dates)),[4203.17,null,4175.72]);
  const older=indexPayload([{date:'2026-10-14',close:4400}]);older.updatedAt='2026-10-14T15:30:00+08:00';
  assert.equal(api.acceptBenchmark(older,{now:NOW,persist:false}),true);
  assert.deepEqual(plain(api.benchmarkValues(dates)),[4203.17,null,4175.72]);
  assert.equal(api.acceptPayload(payload(),{now:NOW,persist:false}),true);
  assert.equal(api.orderedRows()[0].score,50);
});
test('CSI 300 rejects wrong symbol, invalid prices, duplicates and uncompleted closes',()=>{
  const api=engine();
  for(const change of [p=>p.symbol='000985',p=>p.series[0].close=0,p=>p.series[0].close='4200',p=>p.series[0].date='2026-10-11',p=>p.series[0].date=p.series[1].date,p=>p.updatedAt='2026-10-14T14:40:00+08:00',p=>{p.series[1].date='2026-10-15';p.updatedAt='2026-10-15T09:55:00+08:00';}]){
    const candidate=indexPayload();change(candidate);assert.equal(api.normalizeBenchmark(candidate,NOW),null);
  }
});
test('heat keeps its fixed left scale while CSI 300 uses a separate right scale and tooltip unit',()=>{
  const config=engine().chartConfig(),[heat,index]=config.data.datasets,scales=config.options.scales,format=config.options.plugins.tooltip.callbacks.label;
  assert.equal(heat.yAxisID,'y');assert.equal(scales.y.position,'left');assert.equal(scales.y.min,0);assert.equal(scales.y.max,100);
  assert.equal(index.yAxisID,'yIndex');assert.equal(scales.yIndex.position,'right');assert.equal(scales.yIndex.grid.drawOnChartArea,false);assert.equal(index.spanGaps,false);
  assert.match(format({dataset:heat,parsed:{y:56.2}}),/56\.2 \/ 100/);
  assert.match(format({dataset:index,parsed:{y:4075.71}}),/沪深 300 收盘 4,075\.71 点/);
});
