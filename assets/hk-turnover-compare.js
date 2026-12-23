// 港股主板成交额：日线确定相邻交易日，腾讯五日分时提供同一分钟的累计额。
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./market-session.js'));
  else root.HkTurnoverCompare=factory(root.PortfolioMarketSession).createClient({
    visible:()=>!document.hidden&&document.getElementById('t0')?.classList.contains('active'),
    fetchJSON:url=>root._idxFetch(url,{timeout:6000,retries:0}),
    paint(result){
      const label=document.getElementById('hkTurnoverLabel'),value=document.getElementById('hkTurnoverPct');
      if(!label||!value)return;
      label.textContent=result.label;
      value.textContent=result.pct==null?'—':(result.pct>0?'+':'')+result.pct.toFixed(2)+'%';
      value.dataset.direction=result.pct>0?'up':result.pct<0?'down':'flat';
      value.parentElement.title=result.detail;
    }
  });
})(globalThis,function(session){
  'use strict';
  const URL='https://web.ifzq.gtimg.cn/appstock/app/day/query?code=hkHSI';
  const time=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  const valid=x=>Number.isFinite(x)&&x>0;

  function compare(date,previous,amount,base,at=''){
    if(!valid(amount)||!valid(base))return null;
    const suffix=at?' '+at:' 全天';
    return {
      label:at?'较上个交易日同期 · '+at:'较上个交易日',
      pct:Number(((amount/base-1)*100).toFixed(2)),
      detail:date+suffix+'：'+amount.toFixed(2)+' 亿港元\n'+previous+suffix+'：'+base.toFixed(2)+' 亿港元'
    };
  }

  function checkpoints(rows,limit){
    const points=new Map();
    if(!Array.isArray(rows))return points;
    for(const row of rows){
      const [hhmm,,wan,hkd]=String(row).trim().split(/\s+/);
      if(!/^\d{2}[0-5]0$/.test(hhmm))continue;
      const minute=Number(hhmm.slice(0,2))*60+Number(hhmm.slice(2));
      if(minute<570||minute>limit||(minute>720&&minute<=780))continue;
      // 已完成分钟：第 3 列为累计万港元，第 4 列为累计港元。未完成的末行
      // 可能两列都是万港元且时间为下一分钟，不能和历史完整分钟直接相除。
      if(!valid(+wan)||!valid(+hkd)||Math.abs(+wan-hkd/10000)>1)continue;
      points.set(minute,hkd/1e8);
    }
    return points;
  }

  function sameTime(payload,date,previous,limit){
    const days=payload?.data?.hkHSI?.data;
    if(payload?.code!==0||!Array.isArray(days))return null;
    const rows=d=>days.find(day=>day?.date===d.replace(/-/g,''))?.data;
    const today=checkpoints(rows(date),limit),prior=checkpoints(rows(previous),limit);
    for(let minute=Math.floor(limit/10)*10;minute>=570;minute-=10){
      const result=compare(date,previous,today.get(minute),prior.get(minute),time(minute));
      if(result)return {...result,minute};
    }
    return null;
  }

  function createClient({fetchJSON,paint,visible=()=>true,now=Date.now}){
    let pair='',date,previous,live=false,slot='',lastMinute=-1;
    const waiting={label:'较上个交易日同期',pct:null,detail:'等待两日同一时刻的累计成交额'};

    async function refresh(){
      if(!live||!visible()||!session)return;
      const stamp=now(),hk=session.marketState('HK',stamp);
      const close=hk.continuousCloseMinute??960;
      if(hk.date!==date||hk.isClosed||hk.minute<570||hk.minute>=close+10)return;
      // 12:00 至 13:00 共用午间点。收市竞价期间，历史尾点已含竞价，暂不参与比较。
      const minute=hk.minute>=720&&hk.minute<790?720:hk.minute;
      // 上个交易日若为半日市，也只比较双方都有的连续交易时点。
      const priorClose=session.marketState('HK',Date.parse(previous+'T12:00:00+08:00')).continuousCloseMinute??960;
      const limit=Math.min(close-10,priorClose-10,Math.floor(minute/10)*10);
      const key=pair+':'+limit;
      if(slot===key)return;
      slot=key;
      try{
        const raw=await fetchJSON(URL+'&_='+stamp);
        if(slot!==key)return; // 收盘、跨日或新时段已接管。
        const result=sameTime(raw,date,previous,limit);
        if(result&&result.minute>lastMinute){
          lastMinute=result.minute;
          paint(result);
        }
      }catch(_){/* 暂时断网时保留同日最近一次成功结果和真实对比时间。 */}
    }

    function update(series,partial){
      const dates=series.dates;
      date=series.latestDate;
      previous=dates[dates.length-2];
      const id=previous+':'+date;
      if(!partial){
        live=false;
        slot='';
        paint(compare(date,previous,series.latestVal,series.vals[dates.length-2])||
          {label:'较上个交易日',pct:null,detail:'缺少上个交易日的成交额'});
        return;
      }
      if(!live||pair!==id){
        live=true;
        pair=id;
        slot='';
        lastMinute=-1;
        paint(waiting);
      }
      return refresh();
    }
    return {update,refresh};
  }
  return {compare,sameTime,createClient};
});
