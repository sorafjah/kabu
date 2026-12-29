'use strict';
const KEY='kabu-us', CACHE='kabu-us-data';
const RANGES=[['1D','1日',0],['1W','1週間',7],['1M','1か月',31],['3M','3か月',92],['12M','1年',366],['60M','5年',1830]];
const STALE=30*60*1000, PER_MIN=8;
const $=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};

let state={items:[],range:'3M',cols:1,cur:'USD',mode:'chart',costLine:true,pctLine:true,pct:-30,apiKey:'',sort:'code',asc:true,showDay:true};
let cache={};
try{
  const old=JSON.parse(localStorage.getItem(KEY))||{};
  Object.assign(state,old);
  if(old.symbols&&!old.items)state.items=old.symbols.map(s=>({s,lots:[]}));
  if(old.two&&!old.cols)state.cols=2;
  delete state.symbols;delete state.two;
  if(state.cols===4)state.cols=5;
  if(!RANGES.some(r=>r[0]===state.range))state.range='1M';
  cache=JSON.parse(localStorage.getItem(CACHE))||{};
}catch(e){}
const persist=()=>{try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){alert('この端末に保存できませんでした')}};
const saveCache=()=>{try{localStorage.setItem(CACHE,JSON.stringify(cache))}catch(e){}};

/* 入力: 1行に「コード 株数 購入価格」。同じコードは複数行でよい */
function parse(text){
  const map=new Map(), bad=[];
  for(const line of text.split('\n')){
    const t=line.trim().toUpperCase().replace(/(\d),(?=\d{3}(\D|$))/g,'$1').replace(/\$/g,'').split(/[\s,、]+/).filter(Boolean);
    if(!t.length)continue;
    const [s,q,c]=t;
    if(!/^([A-Z]+:)?[A-Z][A-Z0-9.\-]*$/.test(s)||(q!==undefined&&!(+q>0))||(c!==undefined&&!(+c>=0))){bad.push(line);continue}
    if(!map.has(s))map.set(s,{s,lots:[]});
    if(q!==undefined)map.get(s).lots.push([+q,c===undefined?0:+c]);
  }
  return {items:[...map.values()],bad};
}
const unparse=items=>items.map(i=>i.lots.length?i.lots.map(([q,c])=>`${i.s} ${q} ${c}`).join('\n'):i.s).join('\n');

/* 保有の集計。購入価格0は「不明」として損益から除く */
function position(item){
  let qty=0,known=0,cost=0;
  for(const [q,c] of item.lots){qty+=q;if(c>0){known+=q;cost+=q*c}}
  return {qty,known,cost,avg:known?cost/known:0};
}

/* データ取得（1分あたりの回数制限を守る） */
let queue=[],busy=false,calls=[],errors={},note='';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const FX='USD/JPY';
const intraday=()=>state.range==='1D'||state.range==='1W';
const chartKey=s=>intraday()?s+'|15':s;
function need(force){
  if(!state.apiKey||!state.items.length)return;
  const stale=k=>force||!cache[k]||Date.now()-cache[k].t>STALE;
  for(const k of [FX,...state.items.map(x=>x.s)])if(stale(k)&&!queue.includes(k))queue.push(k);
  if(intraday()&&state.mode==='chart'){
    const list=state.items.map(x=>chartKey(x.s)).filter(stale);
    queue=[...list,...queue.filter(k=>!list.includes(k))];
  }
  run();
}
async function run(){
  if(busy)return;
  busy=true;
  while(queue.length){
    calls=calls.filter(t=>Date.now()-t<61000);
    if(calls.length>=PER_MIN){status('無料枠の制限で待機中… あと'+queue.length+'件');await sleep(2000);continue}
    const s=queue[0];
    status('取得中… あと'+queue.length+'件');
    calls.push(Date.now());
    const [name,short]=s.split('|');
    const [ex,sym]=name.includes(':')?name.split(':'):['',name];
    const p=new URLSearchParams({symbol:sym,interval:short?'15min':'1day',outputsize:short?'130':s===FX?'2':'1300',apikey:state.apiKey});
    if(ex)p.set('exchange',ex);
    let j;
    try{j=await (await fetch('https://api.twelvedata.com/time_series?'+p)).json()}
    catch(e){note='通信できませんでした。電波を確認して「更新」を押してください';queue=[];break}
    if(j.code===429){
      if(/day/i.test(j.message||'')&&!/minute/i.test(j.message||'')){note='今日の無料枠を使い切りました（日本時間の午前9時に戻ります）';queue=[];break}
      calls=Array(PER_MIN).fill(Date.now());continue;
    }
    if(j.code===401){note='APIキーが正しくありません。「銘柄編集」で確認してください';queue=[];break}
    queue.shift();
    if(Array.isArray(j.values)&&j.values.length){
      cache[s]={t:Date.now(),d:j.values.map(v=>[v.datetime.slice(0,16),+v.close]).reverse()};
      delete errors[s];note='';saveCache();
    }else errors[s]='データがありません（コードを確認してください）';
    render();
  }
  busy=false;
  status('');
}
function status(t){
  const times=state.items.map(i=>cache[chartKey(i.s)]).filter(Boolean).map(c=>c.t);
  const when=times.length?'取得：'+new Date(Math.min(...times)).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
  const fx=rate()&&state.cur==='JPY'?'　1ドル='+rate().toFixed(2)+'円':'';
  $('status').textContent=t||note||when+fx;
}

/* 表示 */
const rate=()=>cache[FX]?cache[FX].d.at(-1)[1]:0;
const mult=()=>state.cur==='JPY'?rate():1;
function money(usd,sign){
  const m=mult();
  if(!m)return '—';
  const v=usd*m, yen=state.cur==='JPY';
  const d=yen?0:(Math.abs(v)>=10000?0:2);
  const n=Math.abs(v).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
  return (v<0?'-':sign&&v>0?'+':'')+(yen?'¥':'$')+n;
}
const pctText=v=>(v>0?'+':'')+v.toFixed(1)+'%';
const tone=v=>v>0?'up':v<0?'down':'';

/* 並べ替え。値がまだ無い銘柄は、昇順・降順どちらでも末尾 */
function dayChange(s){const c=cache[s];return c&&c.d.length>1?(c.d.at(-1)[1]/c.d.at(-2)[1]-1)*100:null}
function sortValue(item){
  if(state.sort==='day')return dayChange(item.s);
  const c=cache[item.s],p=position(item);
  if(!c)return null;
  const price=c.d.at(-1)[1];
  if(state.sort==='value')return p.qty?price*p.qty:null;
  if(!p.known)return null;
  return state.sort==='rate'?price/p.avg-1:price*p.known-p.cost;
}
/* 前日との差：1株あたりの金額と比率 */
function dayDiff(s){
  const pct=dayChange(s);
  if(pct===null)return null;
  const d=cache[s].d, diff=d.at(-1)[1]-d.at(-2)[1];
  return {pct,amount:money(diff,true),rate:pctText(pct),cls:tone(diff)};
}
const code=i=>i.s.split(':').pop();
function sorted(){
  const dir=state.asc?1:-1;
  return [...state.items].sort((a,b)=>{
    if(state.sort==='code')return dir*code(a).localeCompare(code(b));
    const x=sortValue(a),y=sortValue(b);
    if(x===null||y===null)return (x===null)-(y===null)||code(a).localeCompare(code(b));
    return dir*(x-y)||code(a).localeCompare(code(b));
  });
}

/* start を渡すと横軸は期間に固定し、データが無い左側は空ける */
function draw(canvas,data,avg,start){
  const w=canvas.clientWidth,h=canvas.clientHeight,r=devicePixelRatio||1;
  canvas.width=w*r;canvas.height=h*r;
  const g=canvas.getContext('2d');g.scale(r,r);
  const m=mult();
  if(!m||data.length<2)return;
  const v=data.map(d=>d[1]*m);
  const lines=[];
  if(avg&&state.costLine)lines.push({y:avg*m,color:'#d97706',label:'購入 '+money(avg)});
  if(avg&&state.pctLine){const y=avg*(1+state.pct/100);lines.push({y:y*m,color:'#7c3aed',label:(state.pct>0?'+':'')+state.pct+'% '+money(y)})}
  let lo=Math.min(...v,...lines.map(l=>l.y)),hi=Math.max(...v,...lines.map(l=>l.y));
  const pad=(hi-lo)*.08||1;lo-=pad;hi+=pad;
  const big=matchMedia('(min-width:700px) and (pointer:coarse)').matches, fs=big?14:11;
  const L=4,R=4,T=4,B=fs+5;
  const time=d=>Date.parse(d.slice(0,10)),end=time(data.at(-1)[0]),t0=start&&Date.parse(start);
  const X=i=>L+(w-L-R)*(start?(time(data[i][0])-t0)/(end-t0):i/(v.length-1)),Y=y=>T+(h-T-B)*(1-(y-lo)/(hi-lo));
  g.strokeStyle='#1f4ed8';g.lineWidth=1.6;g.beginPath();
  v.forEach((y,i)=>i?g.lineTo(X(i),Y(y)):g.moveTo(X(i),Y(y)));g.stroke();
  g.font=fs+'px system-ui';
  const halo=(text,x,y,color)=>{g.lineWidth=3;g.strokeStyle='#fff';g.strokeText(text,x,y);g.fillStyle=color;g.fillText(text,x,y)};
  for(const l of lines){
    g.setLineDash([6,4]);g.strokeStyle=l.color;g.lineWidth=1.4;g.beginPath();g.moveTo(L,Y(l.y));g.lineTo(w-R,Y(l.y));g.stroke();g.setLineDash([]);
    halo(l.label,L+2,Y(l.y)-3,l.color);
  }
  const yenFmt=y=>money(y/m);
  g.textAlign='right';
  halo('高 '+yenFmt(Math.max(...v)),w-R-2,T+fs-1,'#777');
  halo('安 '+yenFmt(Math.min(...v)),w-R-2,h-B-4,'#777');
  const when=d=>state.range==='1D'?d.slice(11,16):d.slice(0,10).replace(/-/g,'/');
  g.fillStyle='#888';g.fillText(when(data.at(-1)[0]),w-R,h-4);
  g.textAlign='left';g.fillText(when(start||data[0][0])+(state.range==='1D'?'（米国時間 '+data[0][0].slice(5,10).replace('-','/')+'）':''),L,h-4);
}

/* スマホ幅では2列まで（保存した列数はPC用に残す） */
const colCount=()=>matchMedia('(max-width:699px)').matches?Math.min(state.cols,2):state.cols;

function renderCharts(){
  const grid=$('grid');grid.replaceChildren();grid.className='c'+colCount();
  const days=RANGES.find(r=>r[0]===state.range)[2];
  for(const item of sorted()){
    const card=el('div','card'),head=el('div','head');
    card.appendChild(head);grid.appendChild(card);
    head.appendChild(el('b','',item.s));
    const k=chartKey(item.s),c=cache[k],day=cache[item.s];
    if(!c){card.appendChild(el('div','msg',errors[k]||(state.apiKey?'取得を待っています':'APIキーを登録してください')));continue}
    const price=(day&&day.t>c.t?day:c).d.at(-1)[1],p=position(item);
    head.appendChild(el('span','',money(price)));
    if(p.avg){const d=(price/p.avg-1)*100;head.appendChild(el('span',tone(d),pctText(d)))}
    const move=state.showDay?dayDiff(item.s):null;
    if(move)head.appendChild(el('span',move.cls,'前日比 '+move.amount+'（'+move.rate+'）'));
    const from=new Date(Date.now()-days*864e5).toISOString().slice(0,10);
    const canvas=el('canvas');card.appendChild(canvas);
    const last=c.d.at(-1)[0].slice(0,10);
    const data=state.range==='1D'?c.d.filter(d=>d[0].startsWith(last)):state.range==='1W'?c.d:c.d.filter(d=>d[0]>=from);
    const start=state.range==='1D'||state.range==='1W'?'':from;
    /* 期間の途中から始まる銘柄は、開始日を見出しに出す */
    if(start&&data.length&&Date.parse(data[0][0])-Date.parse(start)>10*864e5)head.appendChild(el('span','since',data[0][0].slice(0,10).replace(/-/g,'/')+'から'));
    draw(canvas,data,p.avg,start);
  }
}

function renderTable(){
  const box=$('table');box.replaceChildren();
  const cards=colCount()>1, grid=el('div','num c'+colCount());
  box.className=cards?'wide':'';
  const t=el('table'),hr=el('tr');
  for(const h of ['銘柄','購入価格','現在値','時価','損益'])hr.appendChild(el('th','',h));
  t.appendChild(hr);
  let value=0,gain=0,cost=0,missing=0,today=0,before=0;
  const row=(cells)=>{const tr=el('tr');for(const [main,sub,cls] of cells){const td=el('td',cls||'',main);if(sub)td.appendChild(el('small','',sub));tr.appendChild(td)}t.appendChild(tr)};
  for(const item of sorted()){
    const c=cache[item.s],p=position(item),price=c?c.d.at(-1)[1]:0;
    const g=price&&p.known?price*p.known-p.cost:null;
    if(price&&p.qty)value+=price*p.qty;else if(p.qty)missing++;
    if(g!==null){gain+=g;cost+=p.cost}
    if(p.qty&&c&&c.d.length>1){const prev=c.d.at(-2)[1];today+=(price-prev)*p.qty;before+=prev*p.qty}
    const vals=[p.avg?money(p.avg):'—',price?money(price):'—',price&&p.qty?money(price*p.qty):'—',g===null?'—':money(g,true)+'（'+pctText(g/p.cost*100)+'）'];
    if(cards){
      const card=el('div','card'),head=el('div','head');
      head.appendChild(el('b','',item.s));if(p.qty)head.appendChild(el('span','',p.qty+'株'));
      card.appendChild(head);
      ['購入価格','現在値','時価','損益'].forEach((name,n)=>{
        const line=el('div','line');line.appendChild(el('span','',name));
        line.appendChild(el('span',n===3&&g!==null?tone(g):'',vals[n]));card.appendChild(line);
        const move=n===1&&state.showDay?dayDiff(item.s):null;
        if(move){
          const extra=el('div','line');extra.appendChild(el('span','','前日比'));
          extra.appendChild(el('span',move.cls,move.amount+'（'+move.rate+'）'));card.appendChild(extra);
        }
      });
      grid.appendChild(card);
    }else{
      const move=state.showDay?dayDiff(item.s):null;
      row([[item.s,p.qty?p.qty+'株':''],[p.avg?money(p.avg):'—'],[price?money(price):'—',move?move.amount+'\n'+move.rate:'',move?move.cls:''],[price&&p.qty?money(price*p.qty):'—'],
      [g===null?'—':money(g,true),g===null?'':pctText(g/p.cost*100),g===null?'':tone(g)]]);
    }
  }
  const total=state.showDay&&before?{amount:money(today,true),rate:pctText(today/before*100),cls:tone(today)}:null;
  row([['合計'],[''],total?['前日比',total.amount+'\n'+total.rate,total.cls]:[''],[money(value)],[money(gain,true),cost?pctText(gain/cost*100):'',tone(gain)]]);
  t.lastChild.className='total';
  if(cards){
    const sum=el('div','card sum');
    sum.appendChild(el('span','','合計時価 '+money(value)));
    sum.appendChild(el('span',tone(gain),'損益 '+money(gain,true)+(cost?'（'+pctText(gain/cost*100)+'）':'')));
    if(total)sum.appendChild(el('span',total.cls,'前日比 '+total.amount+'（'+total.rate+'）'));
    box.append(sum,grid);
  }else box.appendChild(t);
  const notes=[];
  if(missing)notes.push(missing+'銘柄は未取得のため合計に入っていません。');
  if(state.items.some(i=>i.lots.some(l=>!l[1])))notes.push('購入価格が0の株は、時価に含め、損益と購入価格の計算から除いています。');
  if(state.cur==='JPY')notes.push('円表示は、購入価格も現在のレートで換算しています。為替による損益は含みません。');
  box.appendChild(el('p','',notes.join(' ')));
}

function render(){
  const chart=state.mode==='chart';
  $('grid').hidden=!chart;$('table').hidden=chart;$('chartbar').hidden=!chart;
  const on=(box,val)=>{for(const b of $(box).querySelectorAll('button[data-v]'))b.classList.toggle('on',b.dataset.v===String(val))};
  on('modes',state.mode);on('currency',state.cur);on('cols',colCount());on('ranges',state.range);
  $('costLine').classList.toggle('on',state.costLine);
  $('pctLine').classList.toggle('on',state.pctLine);
  $('pct').textContent=(state.pct>0?'+':'')+state.pct+'%';
  $('day').classList.toggle('on',state.showDay);
  $('sort').value=state.sort;
  $('dir').textContent=state.asc?'昇順 ↑':'降順 ↓';
  chart?renderCharts():renderTable();
  if(!busy)status('');
}
const ready=()=>state.items.length&&state.apiKey;
/* page: 'main'（チャート） / 'help'（説明） / 'editor'（入力） */
function show(page){
  $('help').hidden=page!=='help';$('editor').hidden=page!=='editor';$('main').hidden=page!=='main';
  document.querySelector('header').classList.toggle('simple',page!=='main');
  $('status').hidden=page!=='main';
  if(page==='editor'){$('list').value=unparse(state.items);$('apikey').value=state.apiKey}
  if(page==='help')$('start').textContent=ready()?'チャートを見る':'キーと銘柄を入力する';
  if(page==='main')render();
  scrollTo(0,0);
}
for(const [r,label] of RANGES){const b=el('button','',label);b.dataset.v=r;$('ranges').appendChild(b)}
for(const [box,key,conv] of [['modes','mode',String],['currency','cur',String],['cols','cols',Number],['ranges','range',String]]){
  $(box).onclick=e=>{const v=e.target.dataset.v;if(!v)return;state[key]=conv(v);persist();render();need()};
}
$('costLine').onclick=()=>{state.costLine=!state.costLine;persist();render()};
$('pctLine').onclick=()=>{state.pctLine=!state.pctLine;persist();render()};
const step=d=>{state.pct=Math.max(-95,Math.min(300,state.pct+d));state.pctLine=true;persist();render()};
$('sort').onchange=e=>{state.sort=e.target.value;state.asc=state.sort==='code';persist();render()};
$('dir').onclick=()=>{state.asc=!state.asc;persist();render()};
$('day').onclick=()=>{state.showDay=!state.showDay;persist();render()};
$('minus').onclick=()=>step(-5);
$('plus').onclick=()=>step(5);
$('reload').onclick=()=>{note='';need(true)};
$('edit').onclick=()=>show('editor');
$('helpBtn').onclick=()=>show('help');
$('start').onclick=()=>show(ready()?'main':'editor');
$('cancel').onclick=()=>show(ready()?'main':'help');
$('save').onclick=()=>{
  const {items,bad}=parse($('list').value);
  if(bad.length){alert('読み取れない行があります：\n'+bad.join('\n'));return}
  const key=$('apikey').value.trim();
  if(key!==state.apiKey){errors={};note=''}
  state.items=items;state.apiKey=key;persist();show(ready()?'main':'help');need();
};
let timer,lastWidth=innerWidth;
addEventListener('resize',()=>{if(innerWidth===lastWidth)return;lastWidth=innerWidth;clearTimeout(timer);timer=setTimeout(render,200)});
show(!ready()||location.search==='?help'?'help':'main');
need();
