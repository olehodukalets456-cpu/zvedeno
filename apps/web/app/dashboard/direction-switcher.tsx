"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";

export type DirectionOption = { slug:string; name:string };
export type DirectionGroup = { label:string; slugs:string[] };
type Props = { options:DirectionOption[]; selected:string[]; basePath?:string; groups?:DirectionGroup[] };

export function DirectionSwitcher({options,selected,basePath="/dashboard",groups=[]}:Props){
  const router=useRouter();
  const searchParams=useSearchParams();
  const [working,startTransition]=useTransition();
  const [multi,setMulti]=useState(false);
  const [draft,setDraft]=useState<string[]>(selected);
  useEffect(()=>setDraft(selected),[selected.join(",")]);

  const slugs=options.map(item=>item.slug);
  const all=slugs.length===selected.length&&slugs.every(s=>selected.includes(s));
  function selectProjects(next:string[]){
    const valid=slugs.filter(slug=>next.includes(slug));
    if(!valid.length)return;
    const params=new URLSearchParams(searchParams.toString());
    params.set("projects",valid.join(","));
    // Switching directions starts with the correct project-first grouping.
    // Users can still customize grouping afterwards.
    for(const name of ["group1","group2","group3","group4","v"])params.delete(name);
    // The same dashboard route remains mounted; Next.js replaces the results.
    startTransition(()=>router.replace(basePath+"?"+params.toString(),{scroll:false}));
  }
  function toggle(slug:string){
    setDraft(current=>current.includes(slug)?current.filter(s=>s!==slug):[...current,slug]);
  }
  return <section className="looqmeProjectControls" aria-label="Перемикання напрямів">
    <div className="looqmeProjectNav">
      <span className="looqmeProjectLabel">НАПРЯМИ</span>
      {options.map(item=><button type="button" key={item.slug}
        aria-pressed={selected.length===1&&selected.includes(item.slug)}
        className={"looqmeProjectTab "+(selected.length===1&&selected.includes(item.slug)?"selected":"")}
        disabled={working}
        onClick={()=>selectProjects([item.slug])}>{item.name}</button>)}
      {groups.map(group=>{
        const active=group.slugs.length===selected.length&&group.slugs.every(s=>selected.includes(s));
        return <button type="button" key={group.label} aria-pressed={active}
          className={"looqmeProjectTab looqmeGroupTab "+(active?"selected":"")}
          disabled={working} onClick={()=>selectProjects(group.slugs)}>{group.label}</button>;
      })}
      <button type="button" aria-pressed={all} className={"looqmeProjectTab "+(all?"selected":"")}
        disabled={working} onClick={()=>selectProjects(slugs)}>Усі разом</button>
      <button type="button" aria-expanded={multi} className={"looqmeProjectTab looqmeMultiTrigger "+(multi?"selected":"")}
        onClick={()=>{setMulti(v=>!v);setDraft(selected)}}>Обрати кілька</button>
      {working&&<span className="looqmeProjectLoading">Оновлення…</span>}
    </div>
    {multi&&<div className="looqmeMultiPanel">
      <span>Обери напрями для спільного звіту:</span>
      {options.map(item=><label key={item.slug} className="looqmeProjectCheck">
        <input type="checkbox" checked={draft.includes(item.slug)} onChange={()=>toggle(item.slug)}/>
        {item.name}
      </label>)}
      <button type="button" className="trackerButton trackerButtonGreen"
        disabled={!draft.length||working}
        onClick={()=>{selectProjects(draft);setMulti(false)}}>Застосувати вибір</button>
    </div>}
  </section>;
}
