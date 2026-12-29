const $ = id => document.getElementById(id);
const fmt = n => Math.round(n).toLocaleString('ru-RU');
const dateKey = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const localDate = key => {const [y,m,d]=key.split('-').map(Number); return new Date(y,m-1,d);};
const lastDays = (end=new Date()) => Array.from({length:7},(_,i) => {const d=new Date(end); d.setDate(d.getDate()-6+i); return d;});
const svg = (tag, attrs) => {const e=document.createElementNS('http://www.w3.org/2000/svg',tag); Object.keys(attrs).forEach(k=>e.setAttribute(k,attrs[k])); return e;};
let demo = false;
let displayedDays = [];
let selectedDate = '';
const views = {
  overview: ['Обзор здоровья','Твои показатели в одном месте'],
  heart: ['Пульс','Измерения пульса за выбранный день'],
  stats: ['Статистика','Активность и калории по дням']
};
function showView() {
  const requested=location.hash.slice(1);
  const view=Object.prototype.hasOwnProperty.call(views,requested)?requested:'overview';
  document.querySelector('h1').textContent=views[view][0];
  $('subtitle').textContent=views[view][1];
  document.querySelector('.heart').hidden=view==='stats';
  document.querySelector('.lower-grid').hidden=view==='heart';
  document.querySelector('.top-grid').hidden=view==='stats';
  document.querySelector('.activity').hidden=view!=='overview';
  document.querySelector('.top-grid').classList.toggle('single-card',view==='heart');
  document.querySelectorAll('.rail [data-view]').forEach(button=>{
    const active=button.dataset.view===view;
    if(active) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
}
document.querySelectorAll('.rail [data-view]').forEach(button=>{
  button.onclick=()=>{location.hash=button.dataset.view; showView();};
});
window.addEventListener('hashchange',showView);
showView();
const goalOptions = Array.from({length:8},(_,i)=>(i+3)*1000);
const storedGoal = Number(localStorage.getItem('pulse-step-goal'));
let stepGoal = goalOptions.includes(storedGoal) ? storedGoal : 8000;
for(const goal of goalOptions) {
  const option=document.createElement('option');
  option.value=String(goal);
  option.textContent=fmt(goal)+' шагов';
  $('step-goal').appendChild(option);
}
$('step-goal').value=String(stepGoal);
$('step-goal').onchange=event=>{
  stepGoal=Number(event.target.value);
  localStorage.setItem('pulse-step-goal',String(stepGoal));
  render(displayedDays);
};
let heartPoints = [], heartRaw = false, heartDay = '', heartIndex = -1;
let heartCoordinates = [], heartMarker;
let oxygenPoints = [], oxygenPositions = [], oxygenMarker;
function selectOxygen(time) {
  if(!oxygenPoints.length) return;
  const target=Date.parse(time);
  let index=0;
  for(let i=1;i<oxygenPoints.length;i++)
    if(Math.abs(Date.parse(oxygenPoints[i].time)-target)<Math.abs(Date.parse(oxygenPoints[index].time)-target)) index=i;
  const point=oxygenPoints[index], pos=oxygenPositions[index];
  if(Math.abs(Date.parse(point.time)-target)>5*60000) {
    $('oxygen-value').textContent='—'; $('oxygen-caption').textContent='Нет замера в пределах 5 минут';
    oxygenMarker?.setAttribute('visibility','hidden'); return;
  }
  $('oxygen-value').textContent=String(point.percent).replace('.',',');
  $('oxygen-caption').textContent='Замер в '+timeLabel(point.time,true);
  if(oxygenMarker) {
    oxygenMarker.setAttribute('visibility','visible');
    oxygenMarker.setAttribute('cx',pos[0]); oxygenMarker.setAttribute('cy',pos[1]);
  }
}
function renderOxygen(current,day) {
  oxygenPoints=(current?.oxygenSamples||[]).slice().sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));
  const chart=$('oxygen-chart'); chart.replaceChildren(); oxygenMarker=null;
  for(let i=0;i<3;i++) chart.appendChild(svg('line',{x1:0,x2:560,y1:15+i*58,y2:15+i*58,stroke:'#293649','stroke-dasharray':'4 5'}));
  $('oxygen-value').textContent='—';
  $('oxygen-caption').textContent=current?.oxygenStatus==='permission_required'
    ? 'Разреши чтение кислорода в Android-посреднике'
    : current?.oxygenStatus==='empty' ? 'Health Connect не вернул замеры SpO₂ за этот день'
    : 'Статус SpO₂ ещё не получен. Обнови посредник и синхронизируй данные';
  $('oxygen-range').textContent=''; oxygenPositions=[];
  if(!oxygenPoints.length) return;
  let low=100, high=0;
  for(const p of oxygenPoints) {low=Math.min(low,p.percent); high=Math.max(high,p.percent);}
  $('oxygen-range').textContent='Минимум '+String(low).replace('.',',')+'% · максимум '+String(high).replace('.',',')+'%';
  const start=localDate(day), end=localDate(day); end.setDate(end.getDate()+1);
  const floor=Math.max(0,Math.floor(low-2)), ceiling=Math.min(100,Math.max(floor+1,Math.ceil(high+2)));
  oxygenPositions=oxygenPoints.map(p=>[
    Math.max(0,Math.min(560,(Date.parse(p.time)-start.getTime())/(end.getTime()-start.getTime())*560)),
    135-(p.percent-floor)/(ceiling-floor)*115
  ]);
  for(const [x,y] of oxygenPositions) chart.appendChild(svg('circle',{cx:x,cy:y,r:3,fill:'#70c8ff'}));
  oxygenMarker=svg('circle',{r:5,fill:'#70c8ff',stroke:'#fff','stroke-width':1.5});
  chart.appendChild(oxygenMarker);
  selectOxygen(oxygenPoints[oxygenPoints.length-1].time);
}
const timeLabel = (time,seconds=false)=>new Date(time).toLocaleTimeString('ru-RU',
  {hour:'2-digit',minute:'2-digit',...(seconds?{second:'2-digit'}:{})});
function selectHeart(index) {
  if(!heartPoints.length) return;
  heartIndex=Math.max(0,Math.min(heartPoints.length-1,index));
  const point=heartPoints[heartIndex], pos=heartCoordinates[heartIndex];
  selectOxygen(point.time);
  $('heart-position').value=String(heartIndex);
  $('bpm').textContent=fmt(point.bpm);
  const interval=$('heart-interval').value;
  $('heart-caption').textContent=heartRaw && interval==='raw'
    ? 'Замер в '+timeLabel(point.time,true)
    : 'Среднее с '+timeLabel(point.time)+(heartRaw?' · '+interval+' мин':' · 1 час');
  if(heartMarker && pos) {
    heartMarker.setAttribute('cx',pos[0]);
    heartMarker.setAttribute('cy',pos[1]);
  }
}
function renderHeart(current,day) {
  const interval=$('heart-interval').value;
  const raw=current && Array.isArray(current.heartSamples) ? current.heartSamples : [];
  heartRaw=raw.length>0;
  let points=(heartRaw ? raw : (current ? current.heart : [])).slice()
    .sort((a,b)=>Date.parse(a.time)-Date.parse(b.time));
  if(heartRaw && interval!=='raw') {
    const groups=new Map(), width=Number(interval)*60000;
    for(const p of points) {
      const start=Math.floor(Date.parse(p.time)/width)*width;
      const group=groups.get(start)||{sum:0,count:0};
      group.sum+=p.bpm; group.count++; groups.set(start,group);
    }
    points=Array.from(groups,([time,g])=>({time:new Date(time).toISOString(),bpm:g.sum/g.count}));
  }
  const previous=day===heartDay && heartIndex>=0 ? heartPoints[heartIndex]?.time : null;
  heartPoints=points; heartDay=day;
  const chart=$('heart-chart'); chart.replaceChildren(); heartMarker=null;
  for(let i=0;i<4;i++) chart.appendChild(svg('line',{x1:0,x2:560,y1:12+i*42,y2:12+i*42,stroke:'#293649','stroke-dasharray':'4 5'}));
  const slider=$('heart-position'); slider.disabled=!points.length; slider.max=String(Math.max(0,points.length-1));
  const hint=$('heart-hint');
  $('heart-range').textContent='';
  if(!points.length) {
    heartIndex=-1; heartCoordinates=[];
    $('bpm').textContent='—'; $('heart-caption').textContent='За выбранный день измерений нет';
    hint.textContent='Нет замеров для просмотра.'; return;
  }
  let low=Infinity, high=-Infinity;
  for(const p of points) {low=Math.min(low,p.bpm); high=Math.max(high,p.bpm);}
  $('heart-range').textContent='Минимум '+fmt(low)+' · максимум '+fmt(high)+' уд/мин';
  const floor=Math.max(0,Math.floor((low-8)/10)*10), ceiling=Math.ceil((high+8)/10)*10;
  const start=localDate(day), end=localDate(day); end.setDate(end.getDate()+1);
  heartCoordinates=points.map(p=>[
    Math.max(0,Math.min(560,(Date.parse(p.time)-start.getTime())/(end.getTime()-start.getTime())*560)),
    140-(p.bpm-floor)/(ceiling-floor)*128
  ]);
  const stride=Math.max(1,Math.ceil(points.length/1500));
  const line=heartCoordinates.filter((_,i)=>i%stride===0 || i===points.length-1);
  if(line.length>1) chart.appendChild(svg('polyline',{points:line.map(p=>p.join(',')).join(' '),fill:'none',stroke:'#ff7798','stroke-width':3,'stroke-linejoin':'round','stroke-linecap':'round'}));
  heartMarker=svg('circle',{r:5,fill:'#ff7798',stroke:'#fff','stroke-width':1.5});
  chart.appendChild(heartMarker);
  hint.textContent=heartRaw ? 'Нажми на график или передвинь ползунок. Интервалы показывают среднее замеров.' :
    'Доступны только часовые средние. Обнови посредник и синхронизируй данные для точных замеров.';
  const restored=previous ? points.findIndex(p=>p.time===previous) : -1;
  selectHeart(restored>=0 ? restored : points.length-1);
}
$('heart-position').oninput=e=>selectHeart(Number(e.target.value));
$('heart-interval').onchange=()=>{heartIndex=-1; render(displayedDays);};
function selectHeartAt(event) {
  if(!heartPoints.length) return;
  const rect=$('heart-chart').getBoundingClientRect();
  const x=Math.max(0,Math.min(560,(event.clientX-rect.left)/rect.width*560));
  let lo=0, hi=heartCoordinates.length-1;
  while(lo<hi) {const mid=Math.floor((lo+hi)/2); if(heartCoordinates[mid][0]<x) lo=mid+1; else hi=mid;}
  if(lo>0 && Math.abs(heartCoordinates[lo-1][0]-x)<Math.abs(heartCoordinates[lo][0]-x)) lo--;
  selectHeart(lo);
}
$('heart-chart').onpointerdown=selectHeartAt;
$('heart-chart').onpointermove=e=>{if(e.pointerType==='mouse' || e.buttons) selectHeartAt(e);};
function selectOxygenAt(event) {
  if(!oxygenPoints.length) return;
  const rect=$('oxygen-chart').getBoundingClientRect();
  const x=(event.clientX-rect.left)/rect.width*560;
  let index=0;
  for(let i=1;i<oxygenPositions.length;i++) if(Math.abs(oxygenPositions[i][0]-x)<Math.abs(oxygenPositions[index][0]-x)) index=i;
  const time=oxygenPoints[index].time;
  if(heartPoints.length) {
    let nearest=0;
    for(let i=1;i<heartPoints.length;i++) if(Math.abs(Date.parse(heartPoints[i].time)-Date.parse(time))<Math.abs(Date.parse(heartPoints[nearest].time)-Date.parse(time))) nearest=i;
    selectHeart(nearest);
  }
  selectOxygen(time);
}
$('oxygen-chart').onpointerdown=selectOxygenAt;
$('oxygen-chart').onpointermove=e=>{if(e.pointerType==='mouse' || e.buttons) selectOxygenAt(e);};
function chooseDay(days) {
  const keys=days.map(d=>d.date).sort().reverse();
  const select=$('day-select');
  select.replaceChildren();
  const auto=document.createElement('option');
  auto.value=''; auto.textContent='Последний доступный день'; select.appendChild(auto);
  for(const key of keys) {
    const option=document.createElement('option');
    option.value=key;
    option.textContent=localDate(key).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'});
    select.appendChild(option);
  }
  if(selectedDate&&!keys.includes(selectedDate)) selectedDate='';
  select.value=selectedDate;
  return selectedDate||keys[0]||dateKey(new Date());
}
function render(days) {
  displayedDays=days;
  const day=chooseDay(days), current=days.find(d=>d.date===day);
  $('day-caption').textContent=current
    ? 'Данные за '+localDate(day).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'})
    : 'Записей пока нет';
  $('steps').textContent=current ? fmt(current.steps) : '—';
  $('calories').textContent=current ? fmt(current.calories) : '—';
  $('progress').setAttribute('stroke-dasharray',Math.min(100,(current ? current.steps : 0)/stepGoal*100)+' 100');
  renderOxygen(current,day);
  renderHeart(current,day);
  const dates=lastDays(localDate(day)), values=dates.map(d=>days.find(v=>v.date===dateKey(d)));
  const max=Math.max(1,...values.map(v=>v ? v.steps : 0));
  const total=values.reduce((sum,v)=>sum+(v ? v.steps : 0),0);
  const recorded=values.filter(Boolean).length;
  $('week-total').textContent=recorded ? fmt(total) : '—';
  $('week-coverage').textContent=recorded
    ? 'Данные за '+recorded+' из 7 дней · в среднем '+fmt(total/recorded)+' шагов в день'
    : 'Записей за эти 7 дней нет';
  const bars=$('bars'); bars.replaceChildren();
  values.forEach((v,i)=>{
    const column=document.createElement('div');
    column.className='week-column'+(i===6?' latest':'')+(!v?' missing':'');
    const amount=document.createElement('span'); amount.className='week-amount';
    amount.textContent=v ? fmt(v.steps) : '—';
    const track=document.createElement('div'); track.className='week-track';
    const bar=document.createElement('div'); bar.className='week-fill';
    bar.style.height=(v ? Math.max(2,v.steps/max*100) : 2)+'%';
    track.appendChild(bar);
    const label=document.createElement('span'); label.className='week-day';
    label.textContent=dates[i].toLocaleDateString('ru-RU',{weekday:'short'});
    const date=document.createElement('span'); date.className='week-date';
    date.textContent=dates[i].toLocaleDateString('ru-RU',{day:'numeric',month:'numeric'});
    column.title=dates[i].toLocaleDateString('ru-RU')+' · '+(v ? fmt(v.steps)+' шагов' : 'Нет записи');
    column.append(amount,track,label,date); bars.appendChild(column);
  });
}
$('day-select').onchange=event=>{selectedDate=event.target.value; render(displayedDays);};
const requestTimeoutMs = 30000;
async function requestApi(url, options, operation='Запрос к серверу') {
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),requestTimeoutMs);
  try {
    const target=new URL(url,location.origin);
    target.searchParams.set('_request',String(Date.now()));
    return await fetch(target,{...options,signal:controller.signal,cache:'no-store',credentials:'omit',redirect:'error'});
  }
  catch(error) {
    if(error.name==='AbortError') throw new Error(operation+': нет ответа за '+(requestTimeoutMs/1000)+' секунд. Проверь адрес страницы и доступность сервера.');
    throw new Error(operation+': не удалось связаться с сервером. Проверь адрес страницы и локальную сеть.');
  } finally { clearTimeout(timeout); }
}
async function load(token) {
  const r=await requestApi('/api/read',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})},'Загрузка данных');
  if(r.status===401||r.status===403) throw new Error('Ключ не принят. Введи актуальный ключ или PIN из окна сервера.');
  if(!r.ok) throw new Error('Сервер ответил с ошибкой '+r.status);
  return r.json();
}
async function resolveAccessCode(input) {
  const trimmed=input.trim();
  const compact=trimmed.replace(/\s/g,'');
  const keyMatch=trimmed.match(/(?:^|[^a-fA-F0-9])([a-fA-F0-9]{48})(?![a-fA-F0-9])/);
  if(keyMatch) return keyMatch[1].toLowerCase();
  if(!/^\d{6}$/.test(compact)) {
    throw new Error('Введи PIN из 6 цифр или ключ из 48 символов. Можно вставить строку «Код доступа» целиком.');
  }
  const code=compact;
  const r=await requestApi('/api/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})},'Проверка PIN');
  if(!r.ok) {
    const body=await r.json().catch(()=>({}));
    throw new Error(body.error||'PIN не принят. Перезапусти сервер для нового PIN.');
  }
  const body=await r.json();
  if(!body.token) throw new Error('Сервер не вернул ключ. Обнови сервер и повтори.');
  return body.token;
}
async function refresh() {
  const token=localStorage.getItem('pulse-token');
  if(!token) {
    render([]); $('status').textContent='Подключение не настроено';
    $('notice').hidden=false;
    $('notice').textContent='Подключи браузер к серверу через «Подключение». Для Amvera используй ключ из журнала запуска облачного проекта.';
    return;
  }
  try {
    const days=await load(token); demo=false; $('notice').hidden=true; render(days);
    if(days.length) {
      const latest=days.reduce((a,b)=>!a.syncedAt||Date.parse(b.syncedAt)>Date.parse(a.syncedAt)?b:a,{});
      const when=latest.syncedAt?new Date(latest.syncedAt).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
      $('status').textContent=when?'Данные получены · '+when:'Данные получены';
    } else {
      $('status').textContent='Ожидание данных';
      $('notice').hidden=false;
      $('notice').textContent='Браузер подключён. На этом сервере пока нет записей. В Android-посреднике проверь адрес Amvera и ключ, затем запусти синхронизацию.';
    }
  }
  catch(e) {
    $('status').textContent='Ошибка обновления';
    $('notice').hidden=false;
    $('notice').textContent='Не удалось обновить данные: '+(e.message||'неизвестная ошибка');
  }
}
$('settings').onclick=()=>$('dialog').showModal();
$('close').onclick=()=>$('dialog').close();
$('connect').onsubmit=async e=>{
  e.preventDefault();
  const submit=$('connect').querySelector('[type=submit]');
  submit.disabled=true;
  try {
    const token=await resolveAccessCode($('token').value.trim());
    await load(token);
    localStorage.setItem('pulse-token',token); $('error').textContent=''; $('token').value=''; $('dialog').close(); await refresh();
  }
  catch(err) {$('error').textContent=err.message;}
  finally {submit.disabled=false;}
};
$('demo').onclick=()=>{
  const days=lastDays().map((d,i)=>({date:dateKey(d),steps:[4300,7200,6100,8100,5300,9400,5700][i],calories:240+i*18,heart:[]}));
  const d=new Date(); d.setHours(0,0,0,0);
  days[6].heart=Array.from({length:70},(_,i)=>({time:new Date(d.getTime()+i/70*(Date.now()-d.getTime())).toISOString(),bpm:69+Math.round(9*Math.sin(i*.45)+5*Math.sin(i*.19))}));
  days[6].heartSamples=Array.from({length:500},(_,i)=>({time:new Date(d.getTime()+i/500*(Date.now()-d.getTime())).toISOString(),bpm:72+Math.round(12*Math.sin(i*.06)+7*Math.sin(i*.17))}));
  days[6].oxygenSamples=Array.from({length:18},(_,i)=>({time:new Date(d.getTime()+i/18*(Date.now()-d.getTime())).toISOString(),percent:96+Math.round(2*Math.sin(i*.8))}));
  demo=true; render(days); $('notice').hidden=false; $('notice').textContent='Демонстрационные данные'; $('status').textContent='Пример'; $('dialog').close();
};
$('refresh').onclick=async()=>{$('dialog').close(); await refresh();};
$('refresh-interval').value=localStorage.getItem('pulse-refresh-interval')||'300000';
let refreshTimer;
function scheduleRefresh(milliseconds) {
  if(refreshTimer) clearInterval(refreshTimer);
  localStorage.setItem('pulse-refresh-interval',String(milliseconds));
  refreshTimer=setInterval(refresh,milliseconds);
}
$('refresh-interval').onchange=event=>scheduleRefresh(Number(event.target.value));
scheduleRefresh(Number($('refresh-interval').value));
refresh();
