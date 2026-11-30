const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const source=html.slice(html.indexOf('var _turnoverCmpCache ='),html.indexOf('// ── 细分板块（东方财富：'));
function harness(){
  const state={now:Date.parse('2026-11-30T10:00:00+08:00'),active:true,hidden:false,calls:0,phase:0,fail:false};
  class Clock extends Date{constructor(...args){super(...(args.length?args:[state.now]));}static now(){return state.now;}}
  const body={innerHTML:'',querySelector(){return this.innerHTML.includes('mktTurnoverChart')?{}:null;}};
  const stamp={textContent:''};
  const ctx=vm.createContext({Date:Clock,Map,Set,AbortController,setTimeout,clearTimeout,TextDecoder,console:{warn(){}},
    localStorage:{getItem(){return null;},setItem(){}},_updateAllSectorAmountShares(){},
    document:{get hidden(){return state.hidden;},getElementById(id){return id==='tPort'?{classList:{contains:()=>state.active}}:id==='mktTurnoverBody'?body:id==='mktTurnTs'?stamp:null;}},
    _breadthBeijingClock:()=>({date:'2026-11-30',time:state.phase?'10:05':'10:00',minute:600+state.phase*5,isTrading:true}),
    fetch:async()=>{throw Error('Quote unavailable; test minute fallback');}});
  vm.runInContext(source,ctx);
  ctx._turnoverFetchMinutes=async()=>{
    state.calls++;if(state.fail)throw Error('Source unavailable');
    const previous=['09:30','10:00','10:05','15:00'].map(t=>'2026-11-27 '+t+',200000000');
    const today=['2026-11-30 09:30,100000000','2026-11-30 10:00,100000000'];
    if(state.phase)today.push('2026-11-30 10:05,200000000');
    return {data:{trends:previous.concat(today)}};
  };
  return {ctx,state,body,stamp};
}
test('same-time comparison and both curves update at the five-minute boundary even in manual stock mode',async()=>{
  const h=harness();h.ctx._arCur=0;
  await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,2);
  assert.match(h.body.innerHTML,/较前一日同期\(10:00\)/);assert.match(h.body.innerHTML,/-50\.00% 缩量/);
  assert.match(h.body.innerHTML,/约5分钟更新/);
  h.state.now+=299999;await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,2);
  h.state.now++;h.state.phase=1;await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,4);
  assert.match(h.body.innerHTML,/较前一日同期\(10:05\)/);assert.match(h.body.innerHTML,/-33\.33% 缩量/);
  assert.match(h.body.innerHTML,/id="mktTurnoverChart"/);assert.match(h.body.innerHTML,/stroke-dasharray="6 4"/);
});
test('hidden or inactive portfolio pauses new requests and returning catches up once when due',async()=>{
  const h=harness();h.state.hidden=true;await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,0);
  h.state.hidden=false;h.state.active=false;await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,0);
  h.state.active=true;await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,2);
  h.state.now+=600000;h.state.hidden=true;await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,2);
  h.state.hidden=false;await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,4);
  await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,4);
});
test('overlapping timer/manual requests coalesce and failed updates never clear the comparison or curves',async()=>{
  const h=harness();await Promise.all([h.ctx._refreshTurnoverIfDue(),h.ctx._refreshTurnoverIfDue(),h.ctx._doFetchTurnover()]);
  assert.equal(h.state.calls,2);const before=h.body.innerHTML;
  h.state.now+=300000;h.state.fail=true;await h.ctx._refreshTurnoverIfDue();
  assert.ok(h.state.calls>2);assert.match(h.body.innerHTML,/-50\.00% 缩量/);assert.match(h.body.innerHTML,/mktTurnoverChart/);
  const attempts=h.state.calls;await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,attempts,'No 30-second retry storm after outage');
  assert.ok(before.includes('较前一日同期'));
});
test('lunch and after close still permit due catch-up and retain genuine snapshots',async()=>{
  for(const minute of [720,905]){
    const h=harness();h.ctx._breadthBeijingClock=()=>({date:'2026-11-30',time:minute===720?'12:00':'15:05',minute,isTrading:false});
    await h.ctx._refreshTurnoverIfDue();assert.equal(h.state.calls,2);
    assert.match(h.body.innerHTML,/mktTurnoverChart/);assert.match(h.body.innerHTML,/较前一日同期/);
  }
});
test('independent timer, tab access and Safari resume are wired without refreshing other market panels',()=>{
  assert.match(html,/setInterval\(_refreshTurnoverIfDue,30000\)/);
  assert.match(html,/if\(tab==='tPort'\)\{ refreshPortAll\(true\); _refreshTurnoverIfDue\(\); \}/);
  const visibility=html.slice(html.indexOf("document.addEventListener('visibilitychange',function(){"));
  assert.match(visibility,/if\(!document.hidden\)\{[\s\S]*?_refreshTurnoverIfDue\(\)/);
  assert.match(visibility,/if\(e.persisted\)\{[\s\S]*?_refreshTurnoverIfDue\(\)/);
  const fn=source.slice(source.indexOf('function _refreshTurnoverIfDue()'),source.indexOf('function _turnoverChartBox('));
  assert.ok(!/fetchMarketStats\(|_arCur|_isTradingNow\(/.test(fn));
});
