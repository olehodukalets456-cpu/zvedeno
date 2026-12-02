import Link from "next/link";
import { Suspense, type CSSProperties, type ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { createDatabase } from "@zvedeno/database";
import { canManageWorkspace, currentWorkspaceUser } from "../../../lib/auth/workspace-user";
import { SignOutButton } from "../../components/sign-out-button";
import { DirectionSwitcher } from "../../dashboard/direction-switcher";

export const dynamic = "force-dynamic";

type Dim = "project"|"source"|"campaign"|"adGroup"|"creative"|"keyword"|"searchTerm"|"date"|"month"|"account"|"format"|"episode";
type Sort = "spend"|"impressions"|"clicks"|"results"|"ctr"|"cpc"|"cpa";
type Channel = "meta"|"google";
type Row = {
  date:string; month:string; source:Channel; account:string; currency:string; project:string; format:string; episode:string;
  campaign:string; adGroup:string; creative:string; keyword:string; searchTerm:string;
  image:string|null; spend:number; impressions:number; clicks:number;
  results:number|null; resultKind:string;
};
type Node = {
  key:string;label:string;depth:number;dimension:Dim|null;image:string|null;
  spend:number;impressions:number;clicks:number;results:number;
  resultKinds:Set<string>;spendByCurrency:Map<string,number>;count:number;children:Map<string,Node>;
};
type Props = {projectId?:string;unified?:boolean;query:Record<string,string|string[]|undefined>};
const ORDER=["looqme-getbuzz","looqme-hub","looqme-reports","looqme-think"] as const;
const SLUGS = new Set<string>(ORDER);
const DIMS:Record<Dim,string> = {
  project:"Напрям",source:"Джерело",campaign:"Кампанія",adGroup:"Ad Set / Ad Group",creative:"Креатив",
  keyword:"Ключове слово",searchTerm:"Пошуковий запит",date:"Дата",month:"Місяць",account:"Кабінет",format:"Формат відео",episode:"Випуск"
};
const REPORTS=[
  {id:"overview",label:"Зведення",groups:["campaign","creative"] as Dim[]},
  {id:"day",label:"Дні",groups:["date","campaign"] as Dim[]},
  {id:"month",label:"Місяці",groups:["month","campaign"] as Dim[]},
  {id:"campaign",label:"Кампанії",groups:["campaign","creative"] as Dim[]},
  {id:"adgroup",label:"Групи",groups:["adGroup","campaign"] as Dim[]},
  {id:"creative",label:"Креативи",groups:["creative","campaign"] as Dim[]},
  {id:"keywords",label:"Ключі Google",groups:["keyword","campaign"] as Dim[]},
  {id:"search_terms",label:"Пошукові запити",groups:["searchTerm","campaign"] as Dim[]},
  {id:"video",label:"Відео",groups:["format","episode","creative"] as Dim[]}
] as const;

function single(value:string|string[]|undefined){return Array.isArray(value)?value[0]||"":value||"";}
function numeric(value:unknown){const n=Number(value??0);return Number.isFinite(n)?n:0;}
function dateOffset(days:number){const date=new Date();date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);}
function fmt(n:number,d=0){return n.toLocaleString("uk-UA",{minimumFractionDigits:0,maximumFractionDigits:d});}
function money(n:number,currency:string){return fmt(n,2)+" "+currency;}
function videoDimensions(source:Channel,campaign:string,creative:string){
  const name=(campaign+" "+creative).toLocaleLowerCase("uk-UA");
  const format=source==="meta"
    ? /reels|рілс|рілси/.test(name) ? "Instagram Reels" : "Meta відео / інше"
    : /shorts|шортс/.test(name) ? "YouTube Shorts" : "YouTube відео / інше";
  const episode=name.match(/(?:випуск|episode|епізод|\bep\b)[\s#№-]*(\d+)/i);
  return {format,episode:episode?.[1] ? "Випуск #"+episode[1] : "—"};
}
function chooseValue(row:Row,dim:Dim) {
  if(dim==="source")return row.source==="meta"?"Meta Ads":"Google Ads";
  return row[dim] || "—";
}
function emptyNode(key:string,label:string,depth:number,dimension:Dim|null,image:string|null=null):Node {
  return {key,label,depth,dimension,image,spend:0,impressions:0,clicks:0,results:0,resultKinds:new Set(),spendByCurrency:new Map(),count:0,children:new Map()};
}
function increment(node:Node,row:Row) {
  node.spend+=row.spend;
  node.spendByCurrency.set(row.currency,(node.spendByCurrency.get(row.currency)||0)+row.spend);
  node.impressions+=row.impressions;
  node.clicks+=row.clicks;
  if(row.results!==null) {
    node.results+=row.results;
    node.resultKinds.add(row.source+":"+row.resultKind);
  }
  node.count++;
}
function pivot(rows:Row[],dims:Dim[]):Node {
  const root=emptyNode("total","Всього",0,null);
  for(const row of rows){
    increment(root,row);
    let parent=root;
    dims.forEach((dim,index)=>{
      const label=chooseValue(row,dim);
      const key=parent.key+"|"+dim+":"+label;
      let child=parent.children.get(key);
      if(!child){
        child=emptyNode(key,label,index+1,dim,dim==="creative"?row.image:null);
        parent.children.set(key,child);
      }
      if(!child.image&&dim==="creative")child.image=row.image;
      increment(child,row);
      parent=child;
    });
  }
  return root;
}
function metric(node:Node,metric:Sort,currency:string){
  const comparable=node.resultKinds.size===1;
  if(metric==="spend")return Array.from(node.spendByCurrency.entries())
    .sort(([a],[b])=>a.localeCompare(b))
    .map(([code,amount])=>money(amount,code)).join(" · ") || money(0,currency);
  if(metric==="impressions")return fmt(node.impressions);
  if(metric==="clicks")return fmt(node.clicks);
  if(metric==="results")return comparable?fmt(node.results,2):"—";
  if(metric==="ctr")return node.impressions?fmt(node.clicks*100/node.impressions,2)+"%":"—";
  const sameCurrency=node.spendByCurrency.size<=1;
  const unit=node.spendByCurrency.keys().next().value || currency;
  if(metric==="cpc")return sameCurrency&&node.clicks?money(node.spend/node.clicks,unit):"—";
  return comparable&&sameCurrency&&node.results>0?money(node.spend/node.results,unit):"—";
}
const METRICS:Sort[]=["spend","impressions","clicks","results","ctr","cpc","cpa"];
function sortNodes(nodes:Node[],sort:Sort,order:string){
  const v=(n:Node)=>sort==="ctr"?(n.impressions?n.clicks/n.impressions:0)
    :sort==="cpc"?(n.clicks?n.spend/n.clicks:0)
    :sort==="cpa"?(n.resultKinds.size===1&&n.results?n.spend/n.results:0)
    :sort==="results"?n.results:sort==="spend"?n.spend:sort==="clicks"?n.clicks:n.impressions;
  return nodes.sort((a,b)=>(order==="asc"?1:-1)*(v(a)-v(b)));
}
function renderNode(node:Node,dims:Dim[],columns:CSSProperties,sort:Sort,order:string,currency:string):ReactNode{
  const children=sortNodes(Array.from(node.children.values()),sort,order);
  const summary=node.depth===0;
  const cells=<div className={"trackerTreeRow "+(summary?"trackerTreeTotal":"")} style={columns}>
    {summary
      ? <span className="trackerDimensionCell trackerDimensionTotalCell" style={{gridColumn:"1 / span "+Math.max(1,dims.length)}}><strong>▼ Всього</strong></span>
      : Array.from({length:Math.max(1,dims.length)},(_,i)=>(
        <span key={i} className={"trackerDimensionCell "+(i===node.depth-1?"":"trackerDimensionCellEmpty")}>
          {i===node.depth-1&&<span className="trackerTreeLabel">
            <span className={"trackerTreeCaret "+(children.length?"":"isPlaceholder")}>▶</span>
            {node.dimension==="creative"&&(node.image
              ? <img className="trackerTreePreview" src={node.image} alt="" loading="lazy"/>
              : <span className="trackerTreePreview trackerCreativeFallback">—</span>)}
            <span className="trackerTreeLabelText"><strong title={node.label}>{node.label}</strong><small>{node.count} фактів</small></span>
          </span>}
        </span>))}
    {METRICS.map(key=><span key={key} className="trackerMetric">{metric(node,key,currency)}</span>)}
  </div>;
  if(!children.length)return <div key={node.key}>{cells}</div>;
  return <details key={node.key} className={"trackerTreeDetails "+(summary?"trackerTreeRoot":"")} open>
    <summary>{cells}</summary>
    <div className="trackerTreeChildren">{children.map(child=>renderNode(child,dims,columns,sort,order,currency))}</div>
  </details>;
}
function tabUrl(projectId:string,report:string,source:string,range:string,from:string,to:string,
  unified:boolean, selected:string[], query:Record<string,string|string[]|undefined>){
  const q=new URLSearchParams();
  for(const [key,value] of Object.entries(query)){
    const v=Array.isArray(value)?value[0]:value;
    if(v!==undefined)q.set(key,v);
  }
  q.set("report",report);q.set("source",report==="keywords"||report==="search_terms"?"google":source);
  q.set("range",range);
  q.set("projects",selected.join(","));
  // Revert to the new tab's natural grouping; keep the other report controls.
  for(const k of ["group1","group2","group3"])q.delete(k);
  if(range==="custom"){q.set("from",from);q.set("to",to);}
  return (unified?"/dashboard":"/projects/"+projectId+"/analytics")+"?"+q.toString();
}

export async function LooqmeAnalytics({projectId,unified=false,query}:Props){
  const user=await currentWorkspaceUser();
  if(!user)redirect("/auth/sign-in?callbackUrl=%2Fdashboard");
  const {pool}=createDatabase();
  try{
    const projectResult=await pool.query<{id:string;name:string;slug:string;currency:string}>(
      unified
        ? "SELECT id,name,slug,currency FROM projects WHERE workspace_id=$1 AND slug=ANY($2::text[]) AND archived=false"
        : "SELECT id,name,slug,currency FROM projects WHERE id=$1 AND workspace_id=$2 AND archived=false",
      unified ? [user.workspaceId,ORDER] : [projectId,user.workspaceId]
    );
    const available=projectResult.rows.filter(p=>SLUGS.has(p.slug))
      .sort((a,b)=>ORDER.indexOf(a.slug as typeof ORDER[number])-ORDER.indexOf(b.slug as typeof ORDER[number]));
    if(!available.length)notFound();
    const requested=single(query.projects).split(",").filter(Boolean);
    const selected=unified
      ? requested.length ? available.filter(p=>requested.includes(p.slug)) : available.slice(0,1)
      : available;
    if(!selected.length)notFound();
    const project=selected[0]!;
    const selectedIds=selected.map(p=>p.id);
    const selectedSlugs=selected.map(p=>p.slug);
    const combined=selected.length>1;
    const currency=(new Set(selected.map(p=>p.currency)).size===1?project.currency:"USD")||"USD";
    const report=REPORTS.find(r=>r.id===single(query.report))??REPORTS[0]!;
    const googleOnly=report.id==="keywords"||report.id==="search_terms";
    const requestedSource=single(query.source);
    const source=requestedSource==="meta"||requestedSource==="google"?requestedSource:"all";
    const effectiveSource=googleOnly?"google":source;
    const preset=single(query.range)||"last7";
    const to=preset==="custom"&&/^\d{4}-\d{2}-\d{2}$/.test(single(query.to))?single(query.to):dateOffset(0);
    const from=preset==="custom"&&/^\d{4}-\d{2}-\d{2}$/.test(single(query.from))?single(query.from)
      :preset==="last30"?dateOffset(-29):preset==="all"?"2026-11-01":dateOffset(-6);
    const fromDate=from<=to?from:to,toDate=from<=to?to:from;
    const dimValues=[single(query.group1),single(query.group2),single(query.group3)];
    const customDims=dimValues.filter((x):x is Dim=>x in DIMS)
      .filter((x,i,arr)=>arr.indexOf(x)===i);
    const dims=customDims.length?customDims:
      combined ? ["project",...report.groups].slice(0,3) as Dim[] : [...report.groups];
    const accountFilter=single(query.account);
    const search=single(query.search).trim().toLocaleLowerCase("uk-UA");
    const order=single(query.order)==="asc"?"asc":"desc";
    const requestedSort=single(query.sort);
    const sort:Sort=METRICS.includes(requestedSort as Sort)?requestedSort as Sort:"spend";
    const rows:Row[]=[];
    const metaMetricBySlug=(slug:string)=>slug==="looqme-getbuzz"?"action.complete_registration"
      :slug==="looqme-think"?"action.link_click":"action.lead";
    if(!googleOnly&&effectiveSource!=="google"){
      const meta=await pool.query<{
        date:string;campaign:string|null;ad_group:string|null;creative:string|null;
        image:string|null;archived_image:string|null;account:string;
        project_name:string;project_slug:string;currency:string;metrics:Record<string,unknown>;
      }>( `SELECT d.insight_date::text AS date,c.name AS campaign,s.name AS ad_group,
          p.name AS project_name,p.slug AS project_slug,
          p.currency AS currency,
          coalesce(m.canonical_name,a.name) AS creative,m.thumbnail_url AS image,
          m.archived_media_url AS archived_image,aa.external_account_id AS account,d.metrics
          FROM daily_insights d
          LEFT JOIN campaigns c ON c.id=d.campaign_id
          LEFT JOIN ad_sets s ON s.id=d.adset_id
          LEFT JOIN ads a ON a.id=d.ad_id
          LEFT JOIN media_assets m ON m.id=d.media_asset_id
          JOIN ad_accounts aa ON aa.id=d.ad_account_id
          JOIN projects p ON p.id=d.project_id AND p.workspace_id=$4::uuid
          WHERE d.project_id=ANY($1::uuid[]) AND d.insight_date BETWEEN $2::date AND $3::date`,
        [selectedIds,fromDate,toDate,user.workspaceId]);
      for(const item of meta.rows){
        const m=item.metrics||{};
        const metaResultMetric=metaMetricBySlug(item.project_slug);
        rows.push({
          date:item.date,month:item.date.slice(0,7),source:"meta",account:item.account,
          project:item.project_name,currency:item.currency,
          ...videoDimensions("meta",item.campaign||"",item.creative||""),
          campaign:item.campaign||"Без назви",adGroup:item.ad_group||"—",
          creative:item.creative||"Без назви",keyword:"",searchTerm:"",
          image:item.archived_image||item.image||null,
          spend:numeric(m.spend),impressions:numeric(m.impressions),clicks:numeric(m.clicks),
          results:m[metaResultMetric]===null||m[metaResultMetric]===undefined?0:numeric(m[metaResultMetric]),
          resultKind:metaResultMetric
        });
      }
    }
    const grain=report.id==="keywords"?"keyword_day":report.id==="search_terms"?"search_term_day":
      ["creative","adgroup","video"].includes(report.id)?"ad_day":"campaign_day";
    const googleStatus=await pool.query<{status:string;email:string;last_sync_at:Date|null;last_error:string|null}>(
      "SELECT status,email,last_sync_at,last_error FROM google_ads_auth WHERE workspace_id=$1 AND customer_id='8116290737' LIMIT 1",
      [user.workspaceId]
    );
    if(effectiveSource!=="meta"){
      const google=await pool.query<{
        date:string;campaign_name:string;ad_group_name:string|null;project_name:string;
        ad_name:string|null;creative_name:string|null;keyword_text:string|null;
        search_term:string|null;media_url:string|null;currency:string;format:string|null;
        spend:number;impressions:number;clicks:number;conversions:number|null;
      }>(`SELECT g.report_date::text AS date,g.campaign_name,g.ad_group_name,g.ad_name,g.creative_name,
          p.name AS project_name,g.keyword_text,g.search_term,g.media_url,g.currency,g.format,
          spend::float8 AS spend,impressions::float8 AS impressions,
          clicks::float8 AS clicks,conversions::float8 AS conversions
          FROM google_ads_daily_facts g JOIN projects p ON p.id=g.project_id AND p.workspace_id=$5::uuid
          WHERE g.project_id=ANY($1::uuid[]) AND g.grain=$2 AND g.report_date BETWEEN $3::date AND $4::date`,
        [selectedIds,grain,fromDate,toDate,user.workspaceId]);
      for(const item of google.rows){
        // Preserve source currency. Cross-currency totals and unit costs must not be faked.
        rows.push({
          date:item.date,month:item.date.slice(0,7),source:"google",account:"811-629-0737",
          project:item.project_name,currency:item.currency,
          ...videoDimensions("google",item.campaign_name,item.creative_name||item.ad_name||""),
          campaign:item.campaign_name,adGroup:item.ad_group_name||"—",
          creative:item.creative_name||item.ad_name||item.campaign_name,
          keyword:item.keyword_text||"",searchTerm:item.search_term||"",
          image:item.media_url,spend:numeric(item.spend),
          impressions:numeric(item.impressions),clicks:numeric(item.clicks),
          results:item.conversions===null?null:numeric(item.conversions),resultKind:"google.conversions:"+item.project_name
        });
      }
    }
    const filtered=rows.filter(row=>(!accountFilter||row.account===accountFilter)
      &&(!search||[row.campaign,row.adGroup,row.creative,row.keyword,row.searchTerm]
        .some(x=>x.toLocaleLowerCase("uk-UA").includes(search))));
    // Meta data is ad/day; Google uses exactly ONE resource grain per selected view.
    // Never add Google campaign, ad, keyword, and search-term reports together.
    const tree=pivot(filtered,dims);
    const currencyMix=new Set(filtered.map(row=>row.currency)).size>1;
    const metricMix=tree.resultKinds.size>1;
    const effectiveSort=currencyMix&&sort==="spend"?"impressions":sort;
    const columnStyle:CSSProperties={
      gridTemplateColumns:[
        ...Array.from({length:Math.max(dims.length,1)},(_,i):string=>i===0?"minmax(235px,1.6fr)":"minmax(190px,1.15fr)"),
        ...METRICS.map(()=>"minmax(90px,.7fr)")
      ].join(" "),
      minWidth:Math.max(1040,Math.max(dims.length,1)*215+7*102)+"px"
    };
    const status=googleStatus.rows[0];
    const googleLabel=status?.last_sync_at?"Дані синхронізовано":status?"OAuth є, імпорт ще не підтверджено":"Не підключено";
    const canManage=canManageWorkspace(user);
    const selectedNames=selected.map(p=>p.name);
    return <main className="trackerPage looqmeLiveTracker">
      {unified&&<>
        <header className="workspaceProjectBar looqmeUnifiedTopbar">
          <Link className="workspaceProjectBrand" href="/dashboard"><span className="aiBrandMark"/>Zvedeno</Link>
          <span className="looqmeUnifiedHeading">LOOQME · Traffic Intelligence</span>
          <nav className="workspaceProjectLinks" aria-label="Навігація">
            <Link href="/dashboard">Дашборд</Link>
            <Link href="/setup">Підключення</Link>
            {canManage&&<Link href="/users">Користувачі</Link>}
          </nav>
          <div className="workspaceProjectUser">
            <span><strong>{user.name||user.email}</strong><small>{user.role}</small></span><SignOutButton/>
          </div>
        </header>
        <Suspense fallback={<div className="trackerStatusBar">Напрями LOOQME</div>}>
          <DirectionSwitcher options={available.map(p=>({slug:p.slug,name:p.name}))} selected={selectedSlugs}/>
        </Suspense>
      </>}
      <header className="trackerHeader">
        <div className="trackerTitle"><span>LOOQME · {combined?selected.length+" НАПРЯМИ":project.slug.toUpperCase()}</span>
          <strong>{combined?"ЗВЕДЕНИЙ ЗВІТ · "+selectedNames.join(" + "):project.name.toUpperCase()+" · REPORT"}</strong></div>
        <div className="trackerHeaderActions">
          {canManage&&<form action={combined?"/api/dashboard/sync-meta":"/api/projects/"+project.id+"/sync"} method="post">
            {combined&&<input type="hidden" name="projects" value={selectedSlugs.join(",")}/>}
            <button type="submit" className="trackerButton trackerButtonGreen">Оновити Meta</button>
          </form>}
          {canManage&&status&&<form action="/api/integrations/google-ads/sync" method="post">
            <button type="submit" className="trackerButton trackerButtonGhost">Оновити Google</button>
          </form>}
          {canManage&&!status&&<Link className="trackerButton trackerButtonGhost" href="/api/integrations/google-ads/connect">Підключити Google</Link>}
        </div>
      </header>
      <nav className="savedReports" aria-label="Звіти">
        <span className="savedReportsLabel">ЗВІТИ</span>
        {REPORTS.map(tab=><Link key={tab.id}
          className={"savedReportLink "+(tab.id===report.id?"isActive":"")}
          href={tabUrl(project.id,tab.id,googleOnly?"google":source,preset,fromDate,toDate,unified,selectedSlugs,query)}>{tab.label}</Link>)}
      </nav>
      {unified&&single(query.metaSynced)&&<div className="trackerStatusBar">
        <span>Meta: <strong>{single(query.metaSynced)==="ok"?"Оновлено":single(query.metaSynced)==="partial"?"Часткове оновлення":"Помилка синхронізації"}</strong></span>
        <span>Отримано записів: <strong>{single(query.metaRows)||"—"}</strong></span>
      </div>}
      {unified&&single(query.googleAds)&&<div className="trackerStatusBar">
        <span>Google Ads: <strong>{single(query.googleAds)==="synced"?"Імпорт завершено":"OAuth підключено"}</strong></span>
      </div>}
      {unified&&single(query.error)&&<div className="trackerStatusBar">
        <span>Помилка Google Ads: <strong>{single(query.error)}</strong></span>
      </div>}
      <div className="trackerStatusBar">
        <span>Meta Ads: <strong>112735379517842</strong></span>
        <span>Google Ads: <strong>{googleLabel}</strong></span>
        <span><Link href="/api/integrations/google-ads/connect">Google OAuth</Link></span>
        {selectedSlugs.includes("looqme-think")&&<span>THINK: <strong>кліки за посиланням, не підписки</strong></span>}
      </div>
      <form className="trackerControls" method="get">
        {unified&&<input type="hidden" name="projects" value={selectedSlugs.join(",")}/>}
        <input type="hidden" name="report" value={report.id}/>
        <div className="trackerControlRow trackerControlRowPrimary">
          <label className="trackerField"><span>Джерело</span>
            <select name="source" defaultValue={effectiveSource} disabled={googleOnly}>
              <option value="all">Meta + Google</option><option value="meta">Meta Ads</option>
              <option value="google">Google Ads</option>
            </select>
            {googleOnly&&<input type="hidden" name="source" value="google"/>}
          </label>
          <label className="trackerField trackerFieldWide"><span>Кабінет</span>
            <select name="account" defaultValue={accountFilter}>
              <option value="">Усі кабінети</option>
              <option value="act_112735379517842">Meta · 112735379517842</option>
              <option value="811-629-0737">Google Ads · 811-629-0737</option>
            </select>
          </label>
          <label className="trackerField trackerSearch"><span>Пошук</span>
            <input type="search" name="search" defaultValue={single(query.search)}
              placeholder="Кампанія, креатив, ключове слово..."/></label>
        </div>
        <div className="trackerGroupingBuilder">
          <div className="trackerGroupingSequence">
            {[0,1,2].map(i=><label key={i} className="trackerGroupingSlot">
              <span className="trackerGroupingChip">
                <select name={"group"+(i+1)} defaultValue={dims[i]||""}>
                  <option value="">{i===2?"Додати групування":"Без групування"}</option>
                  {Object.entries(DIMS).map(([key,label])=><option value={key} key={key}>{label}</option>)}
                </select>
              </span>
            </label>)}
          </div>
        </div>
        <div className="trackerControlRow trackerControlRowBottom">
          <label className="trackerField"><span>Період</span>
            <select name="range" defaultValue={preset}>
              <option value="last7">Останні 7 днів</option>
              <option value="last30">Останні 30 днів</option>
              <option value="all">З 1 листопада</option>
              <option value="custom">Власний період</option>
            </select>
          </label>
          <label className="trackerField"><span>Від</span><input type="date" name="from" defaultValue={fromDate}/></label>
          <label className="trackerField"><span>До</span><input type="date" name="to" defaultValue={toDate}/></label>
          <label className="trackerField"><span>Сортування</span>
            <select name="sort" defaultValue={effectiveSort}>
              {METRICS.map(key=><option key={key} value={key}>{({spend:"Спенд",impressions:"Покази",clicks:"Кліки",results:"Результати",ctr:"CTR",cpc:"CPC",cpa:"CPA"} as Record<Sort,string>)[key]}</option>)}
            </select>
          </label>
          <label className="trackerField"><span>Порядок</span>
            <select name="order" defaultValue={order}>
              <option value="desc">За спаданням</option><option value="asc">За зростанням</option>
            </select>
          </label>
          <button type="submit" className="trackerButton trackerButtonGreen trackerApplyButton">Застосувати</button>
        </div>
      </form>
      <div className="trackerStatusBar">
        <span>Напрями: <strong>{selectedNames.join(" + ")}</strong></span>
        <span>Зріз: <strong>{report.label}</strong></span>
        <span>Записів: <strong>{filtered.length}</strong></span>
        <span>Період: <strong>{fromDate} — {toDate}</strong></span>
        <span>Групування: <strong>{dims.map(dim=>DIMS[dim]).join(" → ")}</strong></span>
      </div>
      <section className="trackerTreePanel">
        <div className="trackerTreeHeader trackerTreeRow" style={columnStyle}>
          {(dims.length?dims:["source" as Dim]).map(dim=><span className="trackerDimensionHeader" key={dim}>{DIMS[dim]}</span>)}
          {["Спенд","Покази","Кліки","Результати","CTR","CPC","CPA"].map(label=><span key={label}>{label}</span>)}
        </div>
        <div className="trackerTreeBody">{renderNode(tree,dims,columnStyle,effectiveSort,order,currency)}</div>
        {!filtered.length&&<div className="trackerEmpty">
          {effectiveSource==="google"?"Google Ads ще не має завантажених даних для цього зрізу. Перевір Explorer access, авторизуй Google й запусти імпорт.":"За вибраними фільтрами даних немає."}
        </div>}
      </section>
      {currencyMix&&<div className="trackerStatusBar">
        <strong>Валюти Meta / Google різні.</strong>
        Спенд показано окремо в USD та UAH. Загальну суму й CPC/CPA без конвертації не рахуємо. За змішаних валют сортуємо за показами.
      </div>}
      {metricMix&&<div className="trackerStatusBar">
        <strong>Різні результативні події.</strong>
        Ліди, реєстрації, кліки THINK та Google-конверсії не складаються в одну цифру. Для точного CPA обери одне джерело або згрупуй дані за напрямом.
      </div>}
      {status?.last_error&&<div className="trackerStatusBar">Google Ads: {status.last_error}</div>}
    </main>;
  }finally{await pool.end();}
}
