const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const source=html.slice(html.indexOf('const _SECTOR_VOLUME_META ='),html.indexOf('// ── 市场风格（'));
const codes=['BK1136','BK0877','BK1137'];
const sessionTimes=[];
for(let minute=571;minute<=900;minute++){
  if(minute>690&&minute<781)continue;
  sessionTimes.push(String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0'));
}
function harness(){
  const state={now:Date.parse('2026-11-30T10:00:30+08:00'),active:true,hidden:false,phase:0,mode:'live',fail:new Set()};
  const calls=[],elements={},listeners={interval:[],document:{},window:{}};
  class Clock extends Date{constructor(...args){super(...(args.length?args:[state.now]));}static now(){return state.now;}}
  function clock(){
    const d=new Date(state.now+8*3600000),date=d.toISOString().slice(0,10),time=d.toISOString().slice(11,16);
    const minute=d.getUTCHours()*60+d.getUTCMinutes(),weekday=d.getUTCDay();
    return {date,time,minute,weekday,isTrading:weekday>=1&&weekday<=5&&minute>=570&&minute<=900};
  }
  const element=id=>elements[id]||(elements[id]={innerHTML:'',textContent:'',className:'',classList:{contains:()=>state.active,add(){},remove(){}}});
  const ctx=vm.createContext({Date:Clock,Map,Set,Number,JSON,Math,Promise,console:{warn(){}},
    setTimeout:fn=>{queueMicrotask(fn);return 1;},setInterval:(fn,ms)=>listeners.interval.push({fn,ms}),
    window:{addEventListener:(name,fn)=>listeners.window[name]=fn},
    document:{get hidden(){return state.hidden;},getElementById:element,addEventListener:(name,fn)=>listeners.document[name]=fn},
    localStorage:{getItem(){return null;},setItem(){}},_breadthBeijingClock:clock,
    _turnoverCmpCache:{data:null},_marketTurnoverSnapshot:{date:'2026-11-30',tod:'10:00',yi:3},
    _idxFetch:async url=>{
      const code=codes.find(value=>url.includes(value));calls.push({code,url,at:state.now});
      if(state.fail.has(code))throw Error('simulated source failure');
      if(url.includes('/kline/')&&state.mode==='partial')throw Error('final minute not published');
      const date=clock().date,previous='2026-11-27';
      const times=state.mode==='final'?sessionTimes:state.mode==='partial'?sessionTimes.slice(0,-1):sessionTimes.filter(time=>time<=(state.phase?'10:05':'10:00'));
      const rows=(day,price,amount,labels)=>labels.map(time=>`${day} ${time},${price},${amount}`);
      const values=rows(previous,100,1e6,sessionTimes).concat(rows(date,state.phase?120:110,state.phase?2e6:1e6,times));
      return {data:{code,preClose:100,trends:values}};
    }});
  vm.runInContext(source,ctx);
  return {ctx,state,calls,elements,element,clock,listeners,meta:code=>({code,title:code,sourceName:code,color:'#2563eb'})};
}
function countFor(h,code){return h.calls.filter(call=>call.code===code).length;}
function compare(h,code){return h.element('sectorVolumeBody-'+code).innerHTML.match(/sector-volume-compare[^>]*>[\s\S]*?<strong[^>]*>([^<]+)/)?.[1];}
function assertCharts(h,code){
  const view=h.element('sectorVolumeBody-'+code).innerHTML;
  assert.equal((view.match(/<svg\b/g)||[]).length,2,'Keep amount comparison and index-price charts');
  assert.match(view,/stroke-dasharray=/,'Keep the previous-day comparison curve');
  assert.match(view,/sector-index-trend-canvas/);
}

test('all three sector same-time comparisons refresh at five minutes in manual stock mode, with curves, prices and shares',async()=>{
  const h=harness();h.ctx._arCur=0;
  await h.ctx._refreshSectorVolumesIfDue();assert.equal(h.calls.length,3);
  for(const code of codes){
    assert.equal(compare(h,code),'+0.00% 增加');assertCharts(h,code);
    assert.equal(h.element('sectorAmountShareValue-'+code).textContent,'10.00%');
    assert.match(h.element('sectorVolumeBody-'+code).innerHTML,/约5分钟更新/);
  }
  h.state.now+=299999;await h.ctx._refreshSectorVolumesIfDue();assert.equal(h.calls.length,3,'299999ms must not refetch');
  h.state.now++;h.state.phase=1;h.ctx._marketTurnoverSnapshot={date:h.clock().date,tod:'10:05',yi:3.5};
  await h.ctx._refreshSectorVolumesIfDue();assert.equal(h.calls.length,6,'300000ms permits new data for all three sectors');
  for(const code of codes){
    assert.equal(compare(h,code),'+100.00% 增加');assertCharts(h,code);
    assert.equal(h.ctx._sectorVolumeCache[code].data.tod,'10:05');
    assert.equal(h.ctx._sectorVolumeCache[code].data.lastPrice,120);
    assert.ok(Math.abs(h.ctx._sectorVolumeCache[code].data.lastPct-20)<1e-8);
    assert.equal(h.element('sectorAmountShareValue-'+code).textContent,'20.00%');
  }
});

test('hidden/inactive portfolio pauses new sector requests and returning performs one due refresh',async()=>{
  const h=harness();h.state.hidden=true;await h.ctx._refreshSectorVolumesIfDue();assert.equal(h.calls.length,0);
  h.state.hidden=false;h.state.active=false;await h.ctx._refreshSectorVolumesIfDue();assert.equal(h.calls.length,0);
  h.state.active=true;await h.ctx._refreshSectorVolumesIfDue();assert.equal(h.calls.length,3);
  h.state.now+=600000;h.state.hidden=true;await h.ctx._refreshSectorVolumesIfDue();assert.equal(h.calls.length,3);
  h.state.hidden=false;await h.ctx._refreshSectorVolumesIfDue();assert.equal(h.calls.length,6);
  await h.ctx._refreshSectorVolumesIfDue();assert.equal(h.calls.length,6);
});

test('timer, manual group refresh and market-stat refresh overlap without duplicate sector requests',async()=>{
  const h=harness();
  await Promise.all([h.ctx._refreshSectorVolumesIfDue(),h.ctx._refreshSectorVolumesIfDue(),h.ctx._doFetchSectorVolumes()]);
  assert.equal(h.calls.length,3);assert.equal(h.ctx._sectorVolumeFetching,false);
  await h.ctx._doFetchSectorVolumes();assert.equal(h.calls.length,3,'Repeated manual/market-stat calls use five-minute cache');
});

test('failed due refresh retains all valid comparisons/curves and does not retry on every 30-second check',async()=>{
  const h=harness();await h.ctx._refreshSectorVolumesIfDue();
  h.state.now+=300000;codes.forEach(code=>h.state.fail.add(code));await h.ctx._refreshSectorVolumesIfDue();
  for(const code of codes){assert.equal(compare(h,code),'+0.00% 增加');assertCharts(h,code);}
  const failedCalls=h.calls.length;h.state.now+=30000;
  await h.ctx._refreshSectorVolumesIfDue();await h.ctx._doFetchSectorVolumes();assert.equal(h.calls.length,failedCalls);
  h.state.now+=270000;h.state.fail.clear();h.state.phase=1;await h.ctx._refreshSectorVolumesIfDue();
  assert.equal(h.calls.length,failedCalls+3,'Failed sources are eligible again five minutes after attempt');
});

test('one failed card does not delay the other two and does not invalidate its own last comparison',async()=>{
  const h=harness();await h.ctx._refreshSectorVolumesIfDue();h.state.now+=300000;h.state.phase=1;h.state.fail.add('BK0877');
  await h.ctx._refreshSectorVolumesIfDue();
  assert.equal(compare(h,'BK0877'),'+0.00% 增加');
  for(const code of ['BK1136','BK1137'])assert.equal(compare(h,code),'+100.00% 增加');
  const attempts=countFor(h,'BK0877');h.state.now+=30000;await h.ctx._refreshSectorVolumesIfDue();assert.equal(countFor(h,'BK0877'),attempts);
  assert.equal(h.ctx._sectorVolumeFetching,false);
});

test('complete same-day close freezes all three final snapshots instead of repeatedly fetching unchanged data',async()=>{
  const h=harness();h.state.now=Date.parse('2026-11-30T15:05:30+08:00');h.state.mode='final';
  await h.ctx._refreshSectorVolumesIfDue();assert.equal(h.calls.length,3);
  for(const code of codes)assert.equal(h.ctx._sectorVolumeIsClose(h.ctx._sectorVolumeCache[code].data),true);
  h.state.now+=300000;await h.ctx._refreshSectorVolumesIfDue();await h.ctx._doFetchSectorVolumes();
  assert.equal(h.calls.length,3);
  for(const code of codes){assert.match(h.element('sectorVolumeTs-'+code).textContent,/收盘/);assertCharts(h,code);}
});

test('incomplete close retains the original 25-second compare retry and the independent close hook still fills final data',async()=>{
  const h=harness();h.state.now=Date.parse('2026-11-30T15:00:30+08:00');h.state.mode='partial';
  await h.ctx._doFetchSectorVolumes();
  for(const code of codes)assert.equal(h.ctx._sectorVolumeIsClose(h.ctx._sectorVolumeCache[code].data),false);
  const original=h.calls.length;h.state.now+=24999;
  await h.ctx._sectorVolumeCompare(h.meta('BK1136'));assert.equal(h.calls.length,original);
  h.state.now++;h.state.mode='final';
  const final=await h.ctx._sectorVolumeCompare(h.meta('BK1136'));
  assert.equal(h.ctx._sectorVolumeIsClose(final),true);assert.equal(h.calls.length,original+1,'Do not wait five minutes for missing closing minute');
  h.ctx._refreshSectorClose();await new Promise(resolve=>setImmediate(resolve));
  for(const code of codes)assert.equal(h.ctx._sectorVolumeIsClose(h.ctx._sectorVolumeCache[code].data),true);
  assert.equal(h.calls.length,original+3);
  const after=h.calls.length;h.ctx._refreshSectorClose();await new Promise(resolve=>setImmediate(resolve));assert.equal(h.calls.length,after);
});

test('independent sector due checks are wired on timer, tab access, visibility and Safari page restore',()=>{
  assert.match(html,/const _SECTOR_VOLUME_REFRESH_INTERVAL=5\*60\*1000/);
  assert.match(html,/setInterval\(_refreshSectorVolumesIfDue,30000\)/);
  assert.match(html,/if\(tab==='tPort'\)\{[^}]*_refreshSectorVolumesIfDue\(\)/);
  const restore=html.slice(html.indexOf("document.addEventListener('visibilitychange',function(){"));
  assert.match(restore,/if\(!document.hidden\)\{[\s\S]*?_refreshSectorVolumesIfDue\(\)/);
  assert.match(restore,/if\(e.persisted\)\{[\s\S]*?_refreshSectorVolumesIfDue\(\)/);
  const due=source.slice(source.indexOf('function _refreshSectorVolumesIfDue()'),source.indexOf('// 主行情定时器收盘后会停止'));
  assert.doesNotMatch(due,/fetchMarketStats\(|_arCur|_isTradingNow\(/);
  assert.match(source,/setInterval\(_refreshSectorClose,60000\)/,'Keep the pre-existing close completion checker');
});
