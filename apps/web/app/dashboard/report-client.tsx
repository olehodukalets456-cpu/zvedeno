"use client";

import React, { useEffect, useRef, type FormEvent, type ReactNode } from "react";

/** Filters apply immediately (Keitaro-like); search applies on Enter. */
export function AutoSubmitForm({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLFormElement>(null);
  function onChange(event: FormEvent<HTMLFormElement>) {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    const form = ref.current;
    if (!form || target.name === "search") return;
    if (target.name === "from" || target.name === "to") {
      const range = form.elements.namedItem("range") as HTMLSelectElement | null;
      if (range) range.value = "custom";
    }
    form.requestSubmit();
  }
  return <form ref={ref} className={className} method="get" onChange={onChange}>{children}</form>;
}

/** Expand/collapse of grouped rows without reloading the report. */
export function TreeController({ tableId }: { tableId: string }) {
  useEffect(() => {
    const table = document.getElementById(tableId);
    if (!table) return;
    const rows = () => Array.from(table.querySelectorAll<HTMLTableRowElement>("tbody tr[data-id]"));
    function setOpen(row: HTMLTableRowElement, open: boolean) {
      const id = row.dataset.id!;
      row.classList.toggle("isOpen", open);
      for (const other of rows()) {
        const otherId = other.dataset.id!;
        if (!otherId.startsWith(id + ".")) continue;
        if (open) {
          if (other.dataset.parent === id) other.hidden = false;
        } else {
          other.hidden = true;
          other.classList.remove("isOpen");
        }
      }
    }
    function onClick(event: MouseEvent) {
      const target = event.target as HTMLElement;
      const bulk = target.closest<HTMLElement>("[data-tree-all]");
      if (bulk) {
        const open = bulk.dataset.treeAll === "open";
        for (const row of rows()) {
          if (row.dataset.depth !== "1") row.hidden = !open;
          if (row.querySelector("[data-toggle]")) row.classList.toggle("isOpen", open);
        }
        return;
      }
      const toggle = target.closest<HTMLElement>("tr[data-id] .ktCaret, tr[data-id] .ktLabel");
      const row = toggle?.closest<HTMLTableRowElement>("tr[data-id]");
      if (!row || !row.querySelector("[data-toggle]")) return;
      setOpen(row, !row.classList.contains("isOpen"));
    }
    // Large creative preview that floats above the table instead of being clipped by it.
    const preview = document.createElement("div");
    preview.className = "ktPreview";
    preview.hidden = true;
    const previewImg = document.createElement("img");
    preview.appendChild(previewImg);
    document.body.appendChild(preview);
    function place(event: MouseEvent) {
      const width = preview.offsetWidth || 368, height = preview.offsetHeight || 488;
      let left = event.clientX + 18, top = event.clientY - height / 2;
      if (left + width > window.innerWidth - 8) left = event.clientX - width - 18;
      top = Math.max(8, Math.min(top, window.innerHeight - height - 8));
      preview.style.left = left + "px";
      preview.style.top = top + "px";
    }
    function onOver(event: MouseEvent) {
      const img = (event.target as HTMLElement).closest<HTMLImageElement>(".ktThumb img");
      if (!img || !table!.contains(img)) return;
      previewImg.src = img.currentSrc || img.src;
      preview.hidden = false;
      place(event);
    }
    function onMove(event: MouseEvent) { if (!preview.hidden) place(event); }
    function onOut(event: MouseEvent) {
      if ((event.target as HTMLElement).closest(".ktThumb img")) preview.hidden = true;
    }
    previewImg.addEventListener("load", () => { if (!preview.hidden) preview.style.visibility = "visible"; });
    document.addEventListener("click", onClick);
    table.addEventListener("mouseover", onOver);
    table.addEventListener("mousemove", onMove);
    table.addEventListener("mouseout", onOut);
    return () => {
      document.removeEventListener("click", onClick);
      table.removeEventListener("mouseover", onOver);
      table.removeEventListener("mousemove", onMove);
      table.removeEventListener("mouseout", onOut);
      preview.remove();
    };
  }, [tableId]);
  return null;
}

/** Copy a share link to the clipboard. */
export function CopyLinkButton({ url }: { url: string }) {
  async function copy(event: React.MouseEvent<HTMLButtonElement>) {
    const button = event.currentTarget;
    try {
      await navigator.clipboard.writeText(url);
      button.textContent = "Скопійовано ✓";
    } catch {
      window.prompt("Скопіюй посилання:", url);
    }
    setTimeout(() => { button.textContent = "Копіювати"; }, 1600);
  }
  return <button type="button" className="ktBtn ktBtnAccent" onClick={copy}>Копіювати</button>;
}

/** Keitaro-style "+ Фільтр": field / operator / value, appended to the current URL. */
export function FilterAdd({ fields, ops }: { fields: Array<{ id: string; label: string }>; ops: Array<{ id: string; label: string }> }) {
  const ref = useRef<HTMLDetailsElement>(null);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    const form = new FormData(event.currentTarget);
    const value = String(form.get("value") ?? "").trim();
    if (!value) return;
    const params = new URLSearchParams(window.location.search);
    params.append("f", form.get("field") + ":" + form.get("op") + ":" + value);
    params.delete("v");
    window.location.assign(window.location.pathname + "?" + params.toString());
  }
  return <details ref={ref} className="ktPop ktFilterAdd">
    <summary>+ Фільтр</summary>
    <form className="ktPopMenu ktFilterForm" onSubmit={submit} onChange={(event) => event.stopPropagation()}>
      <select name="field" aria-label="Поле">{fields.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>
      <select name="op" aria-label="Умова">{ops.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
      <input name="value" placeholder="Значення, напр. Shorts" autoComplete="off" required />
      <button type="submit" className="ktBtn ktBtnAccent">Додати</button>
    </form>
  </details>;
}

/**
 * Drag the right edge of a name column header to resize it; double-click resets.
 * Widths persist in this browser per column position.
 */
export function ColumnResizer({ tableId }: { tableId: string }) {
  useEffect(() => {
    const table = document.getElementById(tableId);
    if (!table) return;
    const KEY = "kt-col-widths";
    const read = (): Record<string, number> => {
      try { const v = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
    };
    const save = (widths: Record<string, number>) => { try { localStorage.setItem(KEY, JSON.stringify(widths)); } catch { /* private mode */ } };
    const style = document.createElement("style");
    document.head.appendChild(style);
    const apply = (widths: Record<string, number>) => {
      style.textContent = Object.entries(widths)
        .filter(([, w]) => Number.isFinite(w) && w >= 200 && w <= 2000)
        .map(([i, w]) => `#${tableId} tr > .ktName:nth-child(${Number(i) + 1}):not([colspan]) { width: ${w}px; min-width: ${w}px; max-width: ${w}px; }`)
        .join("\n");
    };
    let widths = read();
    apply(widths);
    const handles: HTMLElement[] = [];
    table.querySelectorAll<HTMLTableCellElement>("thead th.ktName").forEach((th) => {
      const index = th.cellIndex;
      const handle = document.createElement("span");
      handle.className = "ktResize";
      handle.title = "Потягніть, щоб змінити ширину; подвійний клік — скинути";
      handle.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        const startX = event.clientX;
        const startW = th.getBoundingClientRect().width;
        handle.setPointerCapture(event.pointerId);
        const move = (e: PointerEvent) => {
          widths = { ...widths, [index]: Math.round(Math.min(2000, Math.max(200, startW + e.clientX - startX))) };
          apply(widths);
        };
        const up = () => {
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", up);
          save(widths);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
      });
      handle.addEventListener("click", (event) => event.stopPropagation());
      handle.addEventListener("dblclick", (event) => {
        event.preventDefault();
        const next = { ...widths };
        delete next[index];
        widths = next;
        apply(widths);
        save(widths);
      });
      th.appendChild(handle);
      handles.push(handle);
    });
    return () => { handles.forEach((h) => h.remove()); style.remove(); };
  }, [tableId]);
  return null;
}
