"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import "./demo.css";

type ProjectId = "getbuzz" | "hub" | "reports" | "think";
type Source = "meta" | "google";
type SourceFilter = "all" | Source;
type View = "overview" | "daily" | "monthly" | "campaign" | "adgroup" | "ads" | "creatives" | "keywords" | "queries" | "video";
type Dimension = "source" | "campaign" | "adgroup" | "ad" | "creative" | "date" | "month" | "format" | "episode" | "keyword" | "query";
type MetricName = "spend" | "impressions" | "clicks" | "ctr" | "cpc" | "conversions" | "cpa" | "views";

type DemoFact = {
  key: string;
  project: ProjectId;
  source: Source;
  campaign: string;
  adgroup: string;
  ad: string;
  creative: string;
  date: string;
  month: string;
  format: string;
  episode: string;
  keyword: string;
  query: string;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number | null;
  views: number | null;
};
type Grouped = { key: string; label: string; second: string; spend: number; impressions: number; clicks: number; conversions: number; hasConversions: boolean; views: number; hasViews: boolean; count: number };

const PROJECTS: {id: ProjectId; name: string; sub: string}[] = [
  { id: "getbuzz", name: "GetBuzz", sub: "Реєстрації / продукт" },
  { id: "hub", name: "LOOQME Hub", sub: "Основний продукт" },
  { id: "reports", name: "Reports", sub: "Лідогенерація" },
  { id: "think", name: "THINK", sub: "Відео / випуски" }
];
const VIEWS: {id: View; title: string; compact: string}[] = [
  {id:"overview",title:"Зведення",compact:"Зведення"},
  {id:"daily",title:"Дні",compact:"Дні"},
  {id:"monthly",title:"Місяці",compact:"Місяці"},
  {id:"campaign",title:"Кампанії",compact:"Кампанії"},
  {id:"adgroup",title:"Групи оголошень",compact:"Групи"},
  {id:"ads",title:"Оголошення",compact:"Оголошення"},
  {id:"creatives",title:"Креативи",compact:"Креативи"},
  {id:"keywords",title:"Ключові слова Google",compact:"Ключі"},
  {id:"queries",title:"Пошукові запити Google",compact:"Запити"},
  {id:"video",title:"Відео та випуски",compact:"Відео"}
];
const DIMS: {id:Dimension;name:string}[] = [
  {id:"source",name:"Джерело"},{id:"campaign",name:"Кампанія"},{id:"adgroup",name:"Ad Set / Ad Group"},
  {id:"ad",name:"Оголошення"},{id:"creative",name:"Креатив"},{id:"date",name:"Дата"},
  {id:"month",name:"Місяць"},{id:"format",name:"Формат"},{id:"episode",name:"Випуск"},
  {id:"keyword",name:"Ключове слово"},{id:"query",name:"Пошуковий запит"}
];
const DEFAULT_DIMS: Record<View, [Dimension,Dimension]> = {
  overview:["source","campaign"], daily:["date","source"], monthly:["month","source"],
  campaign:["campaign","source"],adgroup:["adgroup","campaign"],ads:["ad","campaign"],
  creatives:["creative","campaign"],keywords:["keyword","campaign"],queries:["query","campaign"],video:["format","episode"]
};
const METRICS: {id:MetricName;title:string}[]=[
  {id:"spend",title:"Витрати"},{id:"impressions",title:"Покази"},{id:"clicks",title:"Кліки"},
  {id:"ctr",title:"CTR"},{id:"cpc",title:"CPC"},{id:"conversions",title:"Конверсії"},
  {id:"cpa",title:"CPA"},{id:"views",title:"Перегляди"}
];
type Seed = { project:ProjectId; source:Source; campaign:string; group:string; creative:string; format:string; episode?:string; base:number };
const SEEDS: Seed[] = [
  {project:"getbuzz",source:"meta",campaign:"DO | GETBUZZ | 30.11",group:"UA · Prospecting",creative:"GB · Intro 01",format:"Static",base:29},
  {project:"getbuzz",source:"meta",campaign:"DO | GETBUZZ | 27.11",group:"UA · Retargeting",creative:"GB · Demo video",format:"Reels",base:18},
  {project:"getbuzz",source:"google",campaign:"DO | GETBUZZ | SEARCH | UA",group:"Brand / Product",creative:"Search · GetBuzz",format:"Search",base:37},
  {project:"getbuzz",source:"google",campaign:"DO | GETBUZZ | PMAX",group:"Asset group A",creative:"GB · Video asset",format:"Video",base:24},
  {project:"hub",source:"meta",campaign:"DO | LOOQME-HUB | META | UKR",group:"UA · Broad",creative:"Hub · 7 days",format:"Static",base:45},
  {project:"hub",source:"meta",campaign:"DO | LOOQME-HUB | META | PL",group:"PL · PR",creative:"Hub · Media monitoring",format:"Carousel",base:33},
  {project:"hub",source:"google",campaign:"DO | LOOQME-HUB | SEARCH | Brand",group:"Brand / UA",creative:"LOOQME · Search Ad",format:"Search",base:27},
  {project:"hub",source:"google",campaign:"DO | LOOQME-HUB | SEARCH | Competitors",group:"Competitor group",creative:"LOOQME · Compare",format:"Search",base:38},
  {project:"reports",source:"meta",campaign:"DO | LOOQME-REPORTS | META | UKR",group:"Reports · Lead form",creative:"Reports · 2026 Review",format:"Static",base:64},
  {project:"reports",source:"meta",campaign:"DO | LOOQME-REPORTS | META | PL",group:"Reports · Site",creative:"Reports · AI Visibility",format:"Carousel",base:29},
  {project:"reports",source:"google",campaign:"DO | LOOQME-REPORTS | SEARCH | UA",group:"Media report keywords",creative:"Reports · Search A",format:"Search",base:39},
  {project:"reports",source:"google",campaign:"DO | LOOQME-REPORTS | SEARCH | PL",group:"Competitive research",creative:"Reports · Search B",format:"Search",base:30},
  {project:"think",source:"meta",campaign:"THINK | випуск #4 - рілси",group:"UA · Instagram Reels",creative:"THINK #04 · Reels cut",format:"Reels",episode:"Випуск 4",base:21},
  {project:"think",source:"meta",campaign:"THINK | випуск #3 - рілси",group:"UA · Instagram Reels",creative:"THINK #03 · Short cut",format:"Reels",episode:"Випуск 3",base:17},
  {project:"think",source:"google",campaign:"THINK | YouTube Shorts | випуск #4",group:"YouTube · Shorts",creative:"THINK #04 · Short",format:"Shorts",episode:"Випуск 4",base:26},
  {project:"think",source:"google",campaign:"THINK | YouTube | випуск #3",group:"YouTube · Episode",creative:"THINK #03 · Full episode",format:"YouTube video",episode:"Випуск 3",base:36}
];
const DATES = Array.from({length:20}, (_,i) => {
  const d = new Date(Date.UTC(2026,10,13+i));
  return d.toISOString().slice(0,10);
});

const AD_FACTS: DemoFact[] = SEEDS.flatMap((seed,s) => DATES.map((date,d) => {
  const factor=0.7+((d*7+s*11)%13)/18;
  const spend=Number((seed.base*factor).toFixed(2));
  const impressions=Math.round(spend*(seed.source==="meta"?99:72));
  const clicks=Math.round(impressions*(.012+(s%5)*.004));
  const isThink=seed.project==="think";
  return {
    key:seed.project+"-"+seed.source+"-"+s+"-"+date,project:seed.project,source:seed.source,
    campaign:seed.campaign,adgroup:seed.group,ad:seed.creative+" · Ad 1",
    creative:seed.creative,date,month:date.slice(0,7),format:seed.format,episode:seed.episode||"—",
    keyword:"",query:"",spend,impressions,clicks,
    conversions:isThink?null:Math.round(clicks*(0.04+(s%4)*.01)),
    views:isThink?Math.round(impressions*(.28+(s%4)*.07)):null
  };
}));
const KEYWORDS: DemoFact[] = AD_FACTS.filter(r=>r.source==="google"&&r.project!=="think"&&r.format==="Search")
  .flatMap((r,i)=>[0,1].map((k)=>({
    ...r,key:r.key+"-kw"+k,spend:Number((r.spend*(k?0.38:0.62)).toFixed(2)),
    impressions:Math.round(r.impressions*(k?0.38:0.62)),clicks:Math.round(r.clicks*(k?0.38:0.62)),
    conversions:r.conversions===null?null:Math.round(r.conversions*(k?0.38:0.62)),
    keyword:(r.project==="getbuzz"?["моніторинг соцмереж","моніторинг бренду"]:r.project==="hub"?["медіамоніторинг","аналіз згадок бренду"]:["звіт по медіа","конкурентний аналіз бренду"])[k] ?? "—"
  })));
const QUERIES: DemoFact[] = KEYWORDS.map((r,i)=>({
  ...r,key:r.key+"-query",query:i%2?"сервіс моніторингу бренду":"аналіз інформаційного поля",
  spend:Number((r.spend*.82).toFixed(2)),impressions:Math.round(r.impressions*.82),
  clicks:Math.round(r.clicks*.82),conversions:r.conversions===null?null:Math.round(r.conversions*.82)
}));
function money(n:number):string{return "$"+n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});}
function number(n:number):string{return n.toLocaleString("uk-UA",{maximumFractionDigits:0});}
function aggregate(facts:DemoFact[],first:Dimension,second:Dimension):Grouped[]{
  const map=new Map<string,Grouped>();
  for(const f of facts){
    const a=String(f[first]||"—"),b=String(f[second]||"—"),key=JSON.stringify([a,b]);
    let r=map.get(key);
    if(!r){r={key,label:a,second:b,spend:0,impressions:0,clicks:0,conversions:0,hasConversions:false,views:0,hasViews:false,count:0};map.set(key,r);}
    r.spend+=f.spend;r.impressions+=f.impressions;r.clicks+=f.clicks;
    if(f.conversions!==null){r.conversions+=f.conversions;r.hasConversions=true;}
    if(f.views!==null){r.views+=f.views;r.hasViews=true;}
    r.count++;
  }
  return [...map.values()].sort((a,b)=>b.spend-a.spend);
}
function formatValue(m:MetricName,r:Grouped,allowConversions:boolean,allowViews:boolean):string{
  if(m==="spend")return money(r.spend);
  if(m==="impressions")return number(r.impressions);
  if(m==="clicks")return number(r.clicks);
  if(m==="ctr")return r.impressions?(100*r.clicks/r.impressions).toFixed(2)+"%":"—";
  if(m==="cpc")return r.clicks?money(r.spend/r.clicks):"—";
  if(m==="conversions")return allowConversions&&r.hasConversions?number(r.conversions):"—";
  if(m==="cpa")return allowConversions&&r.hasConversions&&r.conversions?money(r.spend/r.conversions):"—";
  if(m==="views")return allowViews&&r.hasViews?number(r.views):"—";
  return "—";
}
function groupingDescription(view:View):string{
 if(view==="keywords")return "Налаштовані ключі (keyword_view), не пошукові запити.";
 if(view==="queries")return "Фактичні пошукові запити (search_term_view); частина запитів може бути прихована Google.";
 if(view==="video")return "THINK: Reels, YouTube Shorts і окремі випуски.";
 return "Дані згруповані за вибраними вимірами без дублювання різних рівнів звітності.";
}
export default function ZvedenoDemoPage(){
  const [project,setProject]=useState<ProjectId>("reports");
  const [source,setSource]=useState<SourceFilter>("all");
  const [view,setView]=useState<View>("overview");
  const [range,setRange]=useState("14");
  const [first,setFirst]=useState<Dimension>("source");
  const [second,setSecond]=useState<Dimension>("campaign");
  const [search,setSearch]=useState("");
  const [visible,setVisible]=useState<MetricName[]>(["spend","impressions","clicks","ctr","cpc","conversions","cpa"]);
  const [customize,setCustomize]=useState(false);
  const [selected,setSelected]=useState<Grouped|null>(null);
  const [sort,setSort]=useState<MetricName>("spend");
  const projectName=PROJECTS.find(p=>p.id===project)?.name||"";
  const isGoogleOnly=view==="keywords"||view==="queries";
  const validSource:SourceFilter=isGoogleOnly?"google":source;
  const data=useMemo(()=>{
    const base=view==="keywords"?KEYWORDS:view==="queries"?QUERIES:AD_FACTS;
    const limit=Number(range);
    return base.filter(f=>
      f.project===project&&(validSource==="all"||f.source===validSource)
      &&(limit===30||f.date>=(DATES[Math.max(0,DATES.length-limit)] ?? "2026-11-13"))
      &&(view!=="video" || f.format==="Reels"||f.format==="Shorts"||f.format==="YouTube video")
      &&(!search||[f.campaign,f.adgroup,f.ad,f.creative,f.keyword,f.query,f.episode].join(" ").toLowerCase().includes(search.toLowerCase()))
    );
  },[view,project,validSource,range,search]);
  const grouped=useMemo(()=>aggregate(data,first,second),[data,first,second]);
  const sorted=useMemo(()=>[...grouped].sort((a,b)=>{
    if(sort==="ctr")return b.clicks/(b.impressions||1)-a.clicks/(a.impressions||1);
    if(sort==="cpc")return b.spend/(b.clicks||1)-a.spend/(a.clicks||1);
    if(sort==="cpa")return b.spend/(b.conversions||1)-a.spend/(a.conversions||1);
    const comparable = (r:Grouped) => sort==="conversions"?r.conversions:sort==="views"?r.views:sort==="impressions"?r.impressions:sort==="clicks"?r.clicks:r.spend;\n    return comparable(b)-comparable(a);
  }),[grouped,sort]);
  const total=useMemo(()=>aggregate(data,"source","month").reduce<Grouped>((a,b)=>({...a,spend:a.spend+b.spend,impressions:a.impressions+b.impressions,clicks:a.clicks+b.clicks,conversions:a.conversions+b.conversions,hasConversions:a.hasConversions||b.hasConversions,views:a.views+b.views,hasViews:a.hasViews||b.hasViews,count:a.count+b.count}),{key:"total",label:"Загалом",second:"",spend:0,impressions:0,clicks:0,conversions:0,hasConversions:false,views:0,hasViews:false,count:0}),[data]);
  const mixedSources=validSource==="all"&&new Set(data.map(r=>r.source)).size>1;
  const allowConversions=!mixedSources&&project!=="think";
  const allowViews=!mixedSources;
  const graph=useMemo(()=>aggregate(data,"date","source").reduce<Record<string,number>>((acc,r)=>{acc[r.label]=(acc[r.label]||0)+r.spend;return acc;},{}),[data]);
  const graphValues=Object.entries(graph).sort((a,b)=>a[0].localeCompare(b[0]));
  const graphMax=Math.max(1,...graphValues.map(x=>x[1]));
  function changeView(v:View){
    setView(v);const [one,two]=DEFAULT_DIMS[v];setFirst(one);setSecond(two);setSelected(null);
  }
  function changeProject(p:ProjectId){setProject(p);setSelected(null);}
  function downloadCsv(){
    const header=["Вимір 1","Вимір 2",...visible.map(k=>METRICS.find(m=>m.id===k)?.title||k)];
    const rows=sorted.map(r=>[r.label,r.second,...visible.map(m=>formatValue(m,r,allowConversions,allowViews))]);
    const escaped=(cell:string)=>'"'+cell.replaceAll('"','""')+'"';
    const csv="\uFEFF"+[header,...rows].map(row=>row.map(escaped).join(";")).join("\n");
    const blob=new Blob([csv],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob);
    const a=document.createElement("a");a.href=url;a.download="zvedeno-demo-"+project+"-"+view+".csv";a.click();URL.revokeObjectURL(url);
  }
  return <div className="zd">
    <aside className="zd-sidebar">
      <div className="zd-brand"><span className="zd-brandmark">Z</span><span>ZVEDENO <small>ANALYTICS</small></span></div>
      <div className="zd-side-label">WORKSPACE / LOOQME</div>
      <div className="zd-side-caption">Проєкти</div>
      <div className="zd-projects">{PROJECTS.map(p=><button key={p.id} className={"zd-project "+(project===p.id?"active":"")} onClick={()=>changeProject(p.id)}><span className="zd-project-dot"/><span className="zd-project-copy"><strong>{p.name}</strong><small>{p.sub}</small></span><span className="zd-arrow">›</span></button>)}</div>
      <div className="zd-side-label zd-sources-title">ДЖЕРЕЛА ДАНИХ</div>
      <div className="zd-side-source"><span className="zd-source-dot meta"/>Meta Ads <span>ДЕМО</span></div>
      <div className="zd-side-source"><span className="zd-source-dot google"/>Google Ads <span>ДЕМО</span></div>
      <div className="zd-side-foot"><span className="zd-preview-dot"/> Preview workspace <small>Інтерфейс для технічних правок</small></div>
    </aside>
    <div className="zd-content">
      <header className="zd-topbar">
        <div className="zd-breadcrumb">LOOQME <span>/</span> {projectName} <span>/</span> Аналітика</div>
        <div className="zd-header-actions"><span className="zd-demo-pill">● ТЕСТОВІ ДАНІ</span><Link href="/auth/sign-in?callbackUrl=/projects">Робочий кабінет ↗</Link></div>
      </header>
      <main className="zd-main">
        <div className="zd-heading"><div><div className="zd-eyebrow">PERFORMANCE INTELLIGENCE / {project.toUpperCase()}</div><h1>{projectName}</h1><p>Meta Ads + Google Ads в одному звіті. Деталізація від кампаній до креативів і ключових слів.</p></div><button className="zd-export" onClick={downloadCsv}>↓ Експорт CSV</button></div>
        <div className="zd-notice"><strong>Інтерактивне демо.</strong> Усі цифри нижче вигадані для перевірки інтерфейсу й формул, а не отримані з рекламних кабінетів. Meta ще потребує авторизації в Zvedeno; доступ Google Ads Explorer очікує схвалення.</div>
        <div className="zd-toolbar">
          <div className="zd-segments">{([{key:"all",label:"Усі джерела"},{key:"meta",label:"Meta Ads"},{key:"google",label:"Google Ads"}] as {key:SourceFilter;label:string}[]).map(x=><button key={x.key} className={validSource===x.key?"selected":""} onClick={()=>{setSource(x.key);setSelected(null);}} disabled={isGoogleOnly&&x.key!=="google"}>{x.label}</button>)}</div>
          <div className="zd-right-controls"><label>Період <select value={range} onChange={e=>setRange(e.target.value)}><option value="7">7 днів</option><option value="14">14 днів</option><option value="30">Весь період</option></select></label><span className="zd-calendar">13.11–02.12.2026</span></div>
        </div>
        <div className="zd-kpis">{([
          {id:"spend" as MetricName,label:"Витрати",hint:"Разом за період"},
          {id:"impressions" as MetricName,label:"Покази",hint:"Сума показів"},
          {id:"clicks" as MetricName,label:"Кліки",hint:"За джерелом"},
          {id:"ctr" as MetricName,label:"CTR",hint:"Зважений показник"},
          {id:"conversions" as MetricName,label:project==="think"?"Перегляди":"Конверсії",hint: mixedSources?"Окремо по джерелах":"Демо-події"}
        ]).map((x,i)=><div key={i} className="zd-kpi"><span>{x.label}</span><strong>{project==="think"&&i===4?formatValue("views",total,true,allowViews):formatValue(x.id,total,allowConversions,allowViews)}</strong><small>{x.hint}</small></div>)}</div>
        <section className="zd-chart-section"><div className="zd-section-header"><div><span className="zd-eyebrow">DYNAMICS</span><h2>Витрати за днями</h2></div><span>ДЕМО · USD</span></div><div className="zd-chart"><div className="zd-chart-grid"><span>{money(graphMax)}</span><span>{money(graphMax/2)}</span><span>$0</span></div><div className="zd-bars">{graphValues.map(([date,value])=><div className="zd-bar-col" key={date} title={date+": "+money(value)}><div className="zd-bar" style={{height:Math.max(4,100*value/graphMax)+"%"}}/><small>{date.slice(8)}</small></div>)}</div></div></section>
        <section className="zd-report-section"><div className="zd-section-header"><div><span className="zd-eyebrow">REPORT EXPLORER</span><h2>Детальна статистика</h2></div><span>{number(total.count)} денних фактів · {sorted.length} груп</span></div>
          <div className="zd-views">{VIEWS.map(v=><button key={v.id} className={view===v.id?"active":""} onClick={()=>changeView(v.id)}>{v.compact}</button>)}</div>
          <div className="zd-explorer-tools"><label>Групування 1<select value={first} onChange={e=>{setFirst(e.target.value as Dimension);setSelected(null);}}>{DIMS.filter(d=>!isGoogleOnly||d.id!=="format").map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label><span className="zd-then">→</span><label>Групування 2<select value={second} onChange={e=>{setSecond(e.target.value as Dimension);setSelected(null);}}>{DIMS.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label><input className="zd-search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Пошук кампанії, креативу, ключа..."/><button className="zd-columns" onClick={()=>setCustomize(s=>!s)}>⚙ Колонки</button></div>
          {customize&&<div className="zd-column-picker">{METRICS.map(m=><label key={m.id}><input type="checkbox" checked={visible.includes(m.id)} onChange={e=>setVisible(prev=>e.target.checked?[...prev,m.id]:prev.filter(x=>x!==m.id))}/>{m.title}</label>)}</div>}
          <div className="zd-report-hint">{groupingDescription(view)} {mixedSources?" Конверсії та перегляди між платформами не складаємо без підтвердженої відповідності подій.":""}</div>
          <div className="zd-table-scroll"><table className="zd-table"><thead><tr><th>{DIMS.find(d=>d.id===first)?.name}</th><th>{DIMS.find(d=>d.id===second)?.name}</th>{visible.map(m=><th key={m}><button onClick={()=>setSort(m)}>{METRICS.find(x=>x.id===m)?.title} {sort===m?"↓":""}</button></th>)}</tr></thead><tbody><tr className="zd-total"><td>ВСЬОГО</td><td>{sorted.length} груп</td>{visible.map(m=><td key={m}>{formatValue(m,total,allowConversions,allowViews)}</td>)}</tr>{sorted.map((row,i)=><tr key={row.key} className={selected?.key===row.key?"zd-row-selected":""} onClick={()=>setSelected(row)}><td><span className="zd-row-number">{String(i+1).padStart(2,"0")}</span><span className="zd-row-label">{row.label}</span></td><td>{row.second}</td>{visible.map(m=><td key={m}>{formatValue(m,row,allowConversions,allowViews)}</td>)}</tr>)}</tbody></table></div>
          {sorted.length===0&&<div className="zd-empty">За цими фільтрами немає даних. Для ключів і пошукових запитів потрібна Google Search кампанія.</div>}
          {selected&&<div className="zd-detail"><button className="zd-detail-close" onClick={()=>setSelected(null)} aria-label="Закрити">×</button><span className="zd-eyebrow">DRILLDOWN / ВИБРАНА ГРУПА</span><h3>{selected.label}</h3><p>{selected.second}</p><div><span>Витрати <strong>{money(selected.spend)}</strong></span><span>Кліки <strong>{number(selected.clicks)}</strong></span><span>CTR <strong>{formatValue("ctr",selected,true,true)}</strong></span><span>Записів <strong>{selected.count}</strong></span></div><small>У бойовій версії тут буде перехід до оголошень, зображень/відео та вихідних API-подій.</small></div>}
        </section>
        <footer className="zd-footer"><span>ZVEDENO · PREVIEW / LOOQME</span><span>Реальні дані не використовуються · версія для обговорення UI</span></footer>
      </main>
    </div>
  </div>;
}
