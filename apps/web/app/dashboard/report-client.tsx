"use client";

import { useEffect, useRef, type FormEvent, type ReactNode } from "react";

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
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [tableId]);
  return null;
}
