"use client";

import { useState } from "react";

type ShareReportButtonProps = {
  projectId: string;
};

type ShareResponse = {
  url?: string;
  error?: string;
};

export function ShareReportButton({ projectId }: ShareReportButtonProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState("");

  async function createShare() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/projects/${projectId}/share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "create" })
      });
      const data = await response.json() as ShareResponse;
      if (!response.ok || !data.url) throw new Error(data.error || "share_failed");
      setUrl(data.url);
      setOpen(true);
      try {
        await navigator.clipboard.writeText(data.url);
        setMessage("Посилання створено й скопійовано");
      } catch {
        setMessage("Посилання створено");
      }
    } catch {
      setMessage("Не вдалося створити посилання");
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  async function copyShare() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Скопійовано");
    } catch {
      setMessage("Скопіюй посилання вручну");
    }
  }

  async function revokeShare() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/projects/${projectId}/share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "revoke" })
      });
      if (!response.ok) throw new Error("revoke_failed");
      setUrl("");
      setMessage("Доступ за посиланням вимкнено");
    } catch {
      setMessage("Не вдалося вимкнути доступ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ position: "relative" }}>
      <button className="trackerButton trackerButtonGhost" type="button" onClick={url ? () => setOpen((value) => !value) : createShare} disabled={busy}>
        {busy ? "Зачекай…" : "Поділитися"}
      </button>
      {open && (
        <div style={{
          position: "absolute",
          zIndex: 60,
          top: "calc(100% + 10px)",
          right: 0,
          width: 390,
          maxWidth: "min(390px, calc(100vw - 32px))",
          padding: 16,
          border: "1px solid #454545",
          borderRadius: 10,
          background: "#242424",
          boxShadow: "0 18px 50px rgba(0,0,0,.42)"
        }}>
          <div style={{ marginBottom: 10 }}>
            <strong style={{ display: "block", color: "#f4f4f4", fontSize: 14 }}>Звіт для команди</strong>
            <span style={{ display: "block", marginTop: 4, color: "#9b9b9b", fontSize: 12, lineHeight: 1.45 }}>
              Відкрити звіт можуть лише користувачі з підтвердженою поштою та доступом до workspace. Режим перегляду не дозволяє змінювати дані.
            </span>
          </div>
          {url ? (
            <>
              <div style={{ display: "flex", gap: 8 }}>
                <input readOnly value={url} onFocus={(event) => event.currentTarget.select()} style={{
                  minWidth: 0,
                  flex: 1,
                  height: 38,
                  padding: "0 10px",
                  border: "1px solid #4a4a4a",
                  borderRadius: 6,
                  background: "#181818",
                  color: "#eaeaea",
                  fontSize: 12
                }} />
                <button className="trackerButton trackerButtonGreen" type="button" onClick={copyShare}>Копіювати</button>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginTop: 12 }}>
                <button className="trackerButton trackerButtonGhost" type="button" onClick={createShare} disabled={busy}>Нове посилання</button>
                <button className="trackerButton trackerButtonGhost" type="button" onClick={revokeShare} disabled={busy}>Вимкнути доступ</button>
              </div>
            </>
          ) : (
            <button className="trackerButton trackerButtonGreen" type="button" onClick={createShare} disabled={busy}>Створити посилання</button>
          )}
          {message && <div style={{ marginTop: 10, color: message.includes("Не вдалося") ? "#ff8d8d" : "#91d69a", fontSize: 12 }}>{message}</div>}
        </div>
      )}
    </div>
  );
}
