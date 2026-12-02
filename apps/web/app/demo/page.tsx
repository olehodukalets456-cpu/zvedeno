"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import "../projects/[projectId]/analytics/analytics.module.css";
import "../projects/[projectId]/analytics/analytics-overrides.css";
import "./demo.css";

type ProjectId = "getbuzz" | "hub" | "reports" | "think";
type Source = "meta" | "google";
type SourceFilter = "all" | Source;
type View = "overview" | "daily" | "monthly" | "campaign" | "adgroup" | "ads" | "creatives" | "keywords" | "queries" | "video";
type Dimension = "funnel" | "source" | "campaign" | "adgroup" | "ad" | "creative" | "date" | "month" | "format" | "episode" | "keyword" | "query";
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
  {id:"funnel",name:"Воронка"},{id:"source",name:"Джерело"},{id:"campaign",name:"Кампанія"},{id:"adgroup",name:"Ad Set / Ad Group"},
  {id:"ad",name:"Оголошення"},{id:"creative",name:"Креатив"},{id:"date",name:"Дата"},
  {id:"month",name:"Місяць"},{id:"format",name:"Формат"},{id:"episode",name:"Випуск"},
  {id:"keyword",name:"Ключове слово"},{id:"query",name:"Пошуковий запит"}
];
const DEFAULT_DIMS: Record<View, [Dimension,Dimension]> = {
  overview:["funnel","creative"], daily:["date","source"], monthly:["month","source"],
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

function demoFunnel(f:DemoFact):string {
  if (f.project==="think") return f.source==="meta" ? "Instagram Reels" : f.format==="Shorts" ? "YouTube Shorts" : "YouTube · Випуски";
  if (f.source==="google") return f.format==="Search" ? "Пошукова реклама" : "Performance Max";
  return f.project==="reports" ? "Лід-форма Meta" : f.project==="hub" ? "Сайт / лендінг" : "Переходи на GetBuzz";
}
function dimensionValue(f:DemoFact,d:Dimension):string {
  if(d==="funnel") return demoFunnel(f);
  if(d==="source")return f.source==="meta"?"Meta Ads":"Google Ads";
  return String(f[d]||"—");
}
function splitFacts(facts:DemoFact[],d:Dimension):Array<{label:string;rows:DemoFact[]}>{
  const groups=new Map<string,DemoFact[]>();
  for(const fact of facts){const value=dimensionValue(fact,d);const found=groups.get(value);if(found)found.push(fact);else groups.set(value,[fact]);}
  return Array.from(groups,([label,rows])=>({label,rows}));
}
function summarize(rows:DemoFact[],label:string):Grouped {
  const result:Grouped={key:label,label,second:"",spend:0,impressions:0,clicks:0,conversions:0,hasConversions:false,views:0,hasViews:false,count:rows.length};
  for(const f of rows){
    result.spend+=f.spend;result.impressions+=f.impressions;result.clicks+=f.clicks;
    if(f.conversions!==null){result.conversions+=f.conversions;result.hasConversions=true;}
    if(f.views!==null){result.views+=f.views;result.hasViews=true;}
  }
  return result;
}
function metricForRow(metric:MetricName,row:Grouped,rows:DemoFact[]):string {
  const onePlatform=new Set(rows.map(x=>x.source)).size===1;
  return formatValue(metric,row,onePlatform&&rows[0]?.project!=="think",onePlatform);
}
function rowMetrics(facts:DemoFact[],label:string,metrics:MetricName[]){
  const aggregate=summarize(facts,label);
  return metrics.map(metric=><span key={metric} className="trackerMetric">{metricForRow(metric,aggregate,facts)}</span>);
}
function formatCellLabel(label:string,dimension:Dimension,rows:DemoFact[],isOpen:boolean,count:number){
  const isCreative=dimension==="creative"||dimension==="ad";
  const preview=(f:DemoFact)=>f.format==="Shorts"?"SHORTS":f.format==="Reels"?"REELS":f.format==="Search"?"ADS":f.format==="Carousel"?"CAR.":"META";
  return <span className="trackerTreeLabel">
    <span className={"trackerTreeCaret "+(isOpen?"":"isPlaceholder")}>▶</span>
    {isCreative && <span className="trackerTreePreview looqmeCreativeTile">{preview(rows[0]!)}</span>}
    <span className="trackerTreeLabelText"><strong title={label}>{label}</strong><small>{count} денних фактів</small></span>
  </span>;
}
export default function ZvedenoDemoPage(){
  const [project,setProject]=useState<ProjectId>("reports");
  const [source,setSource]=useState<SourceFilter>("all");
  const [view,setView]=useState<View>("overview");
  const [range,setRange]=useState("14");
  const [first,setFirst]=useState<Dimension>("funnel");
  const [second,setSecond]=useState<Dimension>("creative");
  const [search,setSearch]=useState("");
  const [sort,setSort]=useState<MetricName>("spend");
  const [ascending,setAscending]=useState(false);
  const [visible,setVisible]=useState<MetricName[]>(["spend","impressions","clicks","conversions","ctr","cpc","cpa"]);
  const [columnsOpen,setColumnsOpen]=useState(false);
  const [account,setAccount]=useState("all");
  const projectName=PROJECTS.find(p=>p.id===project)?.name||"";
  const isGoogleView=view==="keywords"||view==="queries";
  const effectiveSource=isGoogleView?"google":source;
  const data=useMemo(()=>{
    const base=view==="keywords"?KEYWORDS:view==="queries"?QUERIES:AD_FACTS;
    const cutoff=DATES[Math.max(0,DATES.length-Number(range))]??"2026-11-13";
    return base.filter(f=>f.project===project
      &&(effectiveSource==="all"||f.source===effectiveSource)
      &&(account==="all"||f.source===account)
      &&(range==="30"||f.date>=cutoff)
      &&(view!=="video"||["Reels","Shorts","YouTube video"].includes(f.format))
      &&(!search||[f.campaign,f.adgroup,f.ad,f.creative,f.keyword,f.query,f.episode,demoFunnel(f)].join(" ").toLocaleLowerCase().includes(search.toLocaleLowerCase()))
    );
  },[view,project,effectiveSource,account,range,search]);
  const total=useMemo(()=>summarize(data,"Всього"),[data]);
  const parents=useMemo(()=>{
    return splitFacts(data,first).map(parent=>({...parent,aggregate:summarize(parent.rows,parent.label)})).sort((a,b)=>{
      const value=(x:Grouped)=>sort==="cpc"?x.spend/(x.clicks||1):sort==="cpa"?x.spend/(x.conversions||1):sort==="ctr"?x.clicks/(x.impressions||1):sort==="spend"?x.spend:sort==="clicks"?x.clicks:sort==="impressions"?x.impressions:sort==="views"?x.views:x.conversions;
      return (ascending?1:-1)*(value(a.aggregate)-value(b.aggregate));
    });
  },[data,first,sort,ascending]);
  const dimensionNames=Object.fromEntries(DIMS.map(d=>[d.id,d.name]));
  const rowGrid={gridTemplateColumns:"minmax(215px,1.1fr) minmax(250px,1.25fr) "+visible.map(()=>"minmax(92px,1fr)").join(" "),minWidth:(465+visible.length*100)+"px"};
  function setTab(p:ProjectId){
    setProject(p);setAccount("all");setSource("all");
    setView("overview");setFirst(p==="think"?"format":"funnel");setSecond(p==="think"?"episode":"creative");
  }
  function setReport(v:View){
    setView(v);const dims=DEFAULT_DIMS[v];setFirst(dims[0]);setSecond(dims[1]);
    setAccount("all");
  }
  function exportCsv(){
    const header=[String(dimensionNames[first]),String(dimensionNames[second]),...visible.map(m=>METRICS.find(v=>v.id===m)?.title??m)];
    const records=parents.flatMap(parent=>splitFacts(parent.rows,second).map(child=>{
      const summary=summarize(child.rows,child.label);
      return [parent.label,child.label,...visible.map(m=>metricForRow(m,summary,child.rows))];
    }));
    const csv="\uFEFF"+[header,...records].map(row=>row.map(cell=>'"'+String(cell).replaceAll('"','""')+'"').join(";")).join("\n");
    const blob=new Blob([csv],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob);const a=document.createElement("a");
    a.href=url;a.download="zvedeno-"+project+"-"+view+"-DEMO.csv";a.click();URL.revokeObjectURL(url);
  }
  return <main className="trackerPage looqmeTrackerDemo">
    <header className="trackerHeader">
      <div className="trackerTitle"><span>DEMO REPORT</span><strong>LOOQME · {projectName.toUpperCase()} · REPORT</strong></div>
      <div className="trackerHeaderActions">
        <span className="looqmeTestTag">ТЕСТОВІ ДАНІ</span>
        <a className="trackerButton trackerButtonGhost" href="/projects">Робочі проєкти ↗</a>
      </div>
    </header>
    <nav className="savedReports looqmeProjectTabs" aria-label="Проєкти LOOQME">
      <span className="savedReportsLabel">ПРОЄКТИ</span>
      {PROJECTS.map(p=><button key={p.id} className={"savedReportLink "+(project===p.id?"isActive":"")} onClick={()=>setTab(p.id)}>{p.name}</button>)}
    </nav>
    <nav className="looqmeReportTabs" aria-label="Розріз звіту">
      {VIEWS.map(v=><button key={v.id} onClick={()=>setReport(v.id)} className={view===v.id?"active":""}>{v.compact}</button>)}
    </nav>
    <div className="looqmeDemoWarning"><b>Інтерактивне демо:</b> показники та назви частини кампаній згенеровані для тестування інтерфейсу. Це не статистика з Meta або Google. Google Ads Explorer ще очікує підтвердження.</div>
    <section className="trackerControls">
      <div className="trackerControlRow trackerControlRowPrimary">
        <label className="trackerField"><span>Джерело</span><select value={effectiveSource} disabled={isGoogleView} onChange={e=>setSource(e.target.value as SourceFilter)}><option value="all">Meta + Google</option><option value="meta">Meta Ads</option><option value="google">Google Ads</option></select></label>
        <label className="trackerField trackerSearch"><span>Пошук</span><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Назва креативу / кампанії / ключа..."/></label>
        <label className="trackerField trackerFieldWide"><span>Кабінет</span><select value={account} onChange={e=>setAccount(e.target.value)}><option value="all">Усі кабінети</option><option value="meta">Meta · 112735379517842</option><option value="google">Google Ads · 811-629-0737</option></select></label>
      </div>
      <div className="trackerGroupingBuilder">
        <div className="trackerGroupingSequence">
          <div className="trackerGroupingSlot"><div className="trackerGroupingChip"><select aria-label="Перше групування" value={first} onChange={e=>setFirst(e.target.value as Dimension)}>{DIMS.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></div></div>
          <span className="trackerGroupingArrow">›</span>
          <div className="trackerGroupingSlot"><div className="trackerGroupingChip"><select aria-label="Друге групування" value={second} onChange={e=>setSecond(e.target.value as Dimension)}>{DIMS.filter(d=>d.id!==first).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></div></div>
          <button type="button" className="looqmeColumnButton" onClick={()=>setColumnsOpen(value=>!value)}>Колонки ▾</button>
        </div>
      </div>
      {columnsOpen&&<div className="looqmeMetricPicker">{METRICS.map(m=><label key={m.id}><input type="checkbox" checked={visible.includes(m.id)} onChange={e=>setVisible(current=>e.target.checked?[...current,m.id]:current.filter(x=>x!==m.id))}/>{m.title}</label>)}</div>}
      <div className="trackerControlRow trackerControlRowBottom">
        <label className="trackerField trackerRangePreset"><span>Період</span><select value={range} onChange={e=>setRange(e.target.value)}><option value="7">Останні 7 днів</option><option value="14">Останні 14 днів</option><option value="30">13.11–02.12.2026</option></select></label>
        <label className="trackerField"><span>Сортування</span><select value={sort} onChange={e=>setSort(e.target.value as MetricName)}>{METRICS.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
        <label className="trackerField"><span>Порядок</span><select value={ascending?"asc":"desc"} onChange={e=>setAscending(e.target.value==="asc")}><option value="desc">За спаданням</option><option value="asc">За зростанням</option></select></label>
        <button className="trackerButton trackerButtonGreen trackerApplyButton" onClick={exportCsv}>Експорт CSV</button>
        <button className="trackerButton trackerButtonGhost trackerResetButton" aria-label="Скинути фільтри" onClick={()=>{setTab(project);setSearch("");setRange("14");setSort("spend");setAscending(false);}}>Скинути</button>
      </div>
    </section>
    <div className="trackerStatusBar">
      <span>Звіт: <strong>{projectName} / {VIEWS.find(v=>v.id===view)?.title}</strong></span>
      <span>Креативів: <strong>{new Set(data.map(x=>x.creative)).size}</strong></span>
      <span>Денних фактів: <strong>{data.length}</strong></span>
      <span>Період: <strong>{range==="7"?"Останні 7 днів":range==="14"?"Останні 14 днів":"13.11–02.12.2026"}</strong></span>
      <span>Групування: <strong>{dimensionNames[first]} → {dimensionNames[second]}</strong></span>
    </div>
    <section className="trackerTreePanel looqmeReportTable">
      <div className="trackerTreeHeader trackerTreeRow" style={rowGrid}>
        <span className="trackerDimensionHeader">{dimensionNames[first]}</span>
        <span className="trackerDimensionHeader">{dimensionNames[second]}</span>
        {visible.map(m=><span key={m}>{METRICS.find(x=>x.id===m)?.title}</span>)}
      </div>
      <div className="trackerTreeBody">
        <div className="trackerTreeTotal trackerTreeRow" style={rowGrid}>
          <span className="trackerDimensionCell"><span className="trackerTreeLabel"><strong>▼</strong><span className="trackerTreeLabelText"><strong>Всього</strong></span></span></span>
          <span className="trackerDimensionCell trackerDimensionCellEmpty"/>
          {rowMetrics(data,"Всього",visible)}
        </div>
        {parents.map((parent,index)=>{
          const children=splitFacts(parent.rows,second).map(child=>({...child,summary:summarize(child.rows,child.label)})).sort((a,b)=>ascending?a.summary.spend-b.summary.spend:b.summary.spend-a.summary.spend);
          return <details open key={parent.label+"-"+index} className="trackerTreeDetails looqmeTreeParent">
            <summary className="trackerTreeRow" style={rowGrid}>
              <span className="trackerDimensionCell">{formatCellLabel(parent.label,first,parent.rows,true,parent.rows.length)}</span>
              <span className="trackerDimensionCell trackerDimensionCellEmpty"/>
              {rowMetrics(parent.rows,parent.label,visible)}
            </summary>
            {children.map((child,i)=><div key={child.label+"-"+i} className="trackerTreeRow looqmeTreeChild" style={rowGrid}>
              <span className="trackerDimensionCell trackerDimensionCellEmpty"/>
              <span className="trackerDimensionCell">{formatCellLabel(child.label,second,child.rows,false,child.rows.length)}</span>
              {rowMetrics(child.rows,child.label,visible)}
            </div>)}
          </details>;
        })}
        {data.length===0&&<div className="trackerEmpty">За цими фільтрами немає даних.</div>}
      </div>
    </section>
    <div className="looqmeTableFooter">Дані демонстраційні · Ключові слова й пошукові запити мають власні зрізи, щоб не подвоювати витрати · <a href="/projects">Перейти до реального робочого кабінету</a></div>
  </main>;
}
