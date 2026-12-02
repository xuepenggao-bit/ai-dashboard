/* Eastmoney's market-wide industry board ranking (not themes or holdings). */
(function(root){
  'use strict';
  const STORE='aiDashboard.marketIndustryLeaders.v1',MINUTE=60000;
  const QUERY='pn=1&pz=10&po=1&np=1&fltt=2&invt=2&fid=f3&fields=f12,f14,f3,f124&fs=m%3A90%2Bs%3A4';
  const URLS=[
    'https://emdatah5.eastmoney.com/dc/ZJLX/getZDYLBData',
    'https://push2.eastmoney.com/api/qt/clist/get',
    'https://push2delay.eastmoney.com/api/qt/clist/get',
  ];
  function clock(ts){
    const d=new Date(ts+480*MINUTE);
    return {date:d.toISOString().slice(0,10),time:d.toISOString().slice(11,16),minute:d.getUTCHours()*60+d.getUTCMinutes(),weekday:d.getUTCDay()};
  }
  function validRow(row,now,state){
    if(!row||typeof row.code!=='string'||!/^BK\d{4,6}$/.test(row.code)||typeof row.name!=='string'||!row.name.trim()||row.name.length>32||
      !Number.isFinite(row.pct)||Math.abs(row.pct)>100||!Number.isSafeInteger(row.quoteTs)||row.quoteTs<now-21*1440*MINUTE||row.quoteTs>now+MINUTE)return false;
    const q=clock(row.quoteTs),t=clock(now);
    return q.date<=t.date&&q.weekday>0&&q.weekday<6&&q.minute>=570&&
      !(q.date===t.date&&t.minute<570)&&!state?.(row.quoteTs)?.isClosed;
  }
  function normalize(rows,now,state){
    if(!Array.isArray(rows)||rows.length<3||rows.length>10||!rows.every(row=>validRow(row,now,state)))return null;
    if(new Set(rows.map(x=>x.code)).size!==rows.length||new Set(rows.map(x=>clock(x.quoteTs).date)).size!==1)return null;
    rows=[...rows].sort((a,b)=>b.pct-a.pct||a.code.localeCompare(b.code)).slice(0,3);
    return {rows:rows.map(({code,name,pct,quoteTs})=>({code,name:name.trim(),pct,quoteTs})),quoteTs:Math.min(...rows.map(q=>q.quoteTs))};
  }
  function parse(data,now=Date.now(),state){
    const diff=data?.data?.diff;
    if(data?.rc!==0||!Array.isArray(diff)||diff.length<3)return null;
    // The provider sorts this fixed-size page by change, descending. Do not
    // silently skip an invalid leader in the first three slots.
    const rows=diff.slice(0,3).map(row=>row&&({code:row.f12,name:row.f14,pct:row.f3,quoteTs:row.f124*1000}));
    return normalize(rows,now,state);
  }
  function describe(data,now,state){
    const t=clock(now),session=state?.(now),closed=session?.isClosed||[0,6].includes(t.weekday);
    const label=closed?'休市':t.minute<570?'尚未开盘':null;
    if(!data)return label||'行业行情暂不可用';
    const q=clock(data.quoteTs),day=q.date.slice(5).replace('-','/');
    if(q.date!==t.date)return `${day} ${q.time} · ${label||'今日待更新'}`;
    const lastRequired=t.minute>=900?900:t.minute>=690&&t.minute<780?685:t.minute-5;
    return `${day} ${q.time}${q.minute>=900?' · 收盘':q.minute<lastRequired?' · 待更新':''}`;
  }
  function createClient({now=Date.now,state,storage,getJSON,render=()=>{}}){
    let data=null,loaded=false,pending=null,lastAttempt=-Infinity;
    function refresh(force=false){
      const at=now(),t=clock(at),session=state?.(at);
      if(!loaded){
        loaded=true;
        try{data=normalize(JSON.parse(storage?.getItem(STORE)||'null'),at,state);}catch(_){}
      }
      if(data&&!validRow(data.rows[0],at,state))data=null;
      const paint=()=>render(data,describe(data,now(),state));
      if(pending)return pending;
      if(data||session?.isClosed||t.minute<570)paint();
      const completedToday=data&&clock(data.quoteTs).date===t.date&&clock(data.quoteTs).minute>=900;
      const slow=session?.isClosed||[0,6].includes(t.weekday)||t.minute<570||completedToday;
      if(!force&&(completedToday||at-lastAttempt<(slow?5:1)*MINUTE))return Promise.resolve(data);
      lastAttempt=at;
      pending=(async()=>{
        for(const source of URLS){
          let next;
          try{next=parse(await getJSON(source+'?'+QUERY+'&_='+at),now(),state);}catch(_){}
          if(!next)continue;
          if(!data||next.quoteTs>data.quoteTs){
            data=next;
            try{storage?.setItem(STORE,JSON.stringify(next.rows));}catch(_){}
          }
          // A stale mirror cannot stop a newer session from being checked.
          const q=clock(next.quoteTs);
          if(slow||q.date===t.date&&q.minute>=Math.min(900,t.minute>=690&&t.minute<780?685:t.minute-5))break;
        }
        paint();return data;
      })().finally(()=>{pending=null;});
      return pending;
    }
    return {refresh};
  }
  function paint(data,status){
    const list=root.document.getElementById('marketIndustryLeadersList'),note=root.document.getElementById('marketIndustryLeadersStatus');
    if(!list||!note)return;
    const rows=(data?.rows||[]).filter(row=>row.pct>0),key=JSON.stringify(rows);
    if(list.dataset.rendered!==key){
      list.dataset.rendered=key;
      list.replaceChildren(...rows.map(({name,pct},idx)=>{
        const li=root.document.createElement('li'),rank=root.document.createElement('span'),title=root.document.createElement('span'),value=root.document.createElement('strong');
        rank.className='market-industry-rank';rank.textContent=String(idx+1);rank.setAttribute('aria-hidden','true');
        title.className='market-industry-name';title.textContent=title.title=name;
        value.textContent='+'+pct.toFixed(2)+'%';
        li.append(rank,title,value);return li;
      }));
    }
    note.textContent=status+(data&&!rows.length?' · 暂无上涨行业':data&&rows.length<3?' · 仅 '+rows.length+' 个行业上涨':'');
  }
  let browser;
  function refresh(force){
    if(root.document.hidden||!root.document.getElementById('t0')?.classList.contains('active'))return;
    if(!browser){
      let storage;try{storage=root.localStorage;}catch(_){}
      browser=createClient({storage,state:ts=>root.PortfolioMarketSession?.marketState('A',ts),render:paint,
        getJSON:url=>root._idxFetch(url,{timeout:2500,retries:0})});
    }
    return browser.refresh(force);
  }
  if(typeof module==='object'&&module.exports)module.exports={parse,describe,createClient};
  else root.MarketIndustryLeaders={refresh};
})(typeof globalThis!=='undefined'?globalThis:this);
