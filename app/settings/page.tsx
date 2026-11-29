"use client";

import { FormEvent, useEffect, useState } from "react";

type Theme = "DARK" | "LIGHT";

export default function SettingsPage() {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [theme, setTheme] = useState<Theme>("DARK");
  const [themeMessage, setThemeMessage] = useState("");
  const [themeSaving, setThemeSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadTheme() {
      try {
        const response = await fetch("/api/theme", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load appearance setting.");
        if (!cancelled && (data.theme === "DARK" || data.theme === "LIGHT")) {
          setTheme(data.theme);
          document.documentElement.dataset.theme = data.theme.toLowerCase();
        }
      } catch {
        const savedTheme = window.localStorage.getItem("aurevex-theme");
        if (!cancelled && (savedTheme === "DARK" || savedTheme === "LIGHT")) {
          setTheme(savedTheme);
          document.documentElement.dataset.theme = savedTheme.toLowerCase();
        }
      }
    }
    void loadTheme();
    return () => { cancelled = true; };
  }, []);

  async function changeTheme(nextTheme: Theme) {
    if (nextTheme === theme || themeSaving) return;
    setThemeSaving(true);
    setThemeMessage("");
    try {
      const response = await fetch("/api/theme", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ theme: nextTheme }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save appearance setting.");
      setTheme(nextTheme);
      document.documentElement.dataset.theme = nextTheme.toLowerCase();
      window.localStorage.setItem("aurevex-theme", nextTheme);
      setThemeMessage("Appearance saved to your account.");
    } catch (err) {
      setThemeMessage(err instanceof Error ? err.message : "Could not save appearance setting.");
    } finally {
      setThemeSaving(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ currentPassword: current, newPassword: password }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update password.");
      setMessage(data.message || "Password updated successfully.");
      setCurrent("");
      setPassword("");
      setConfirm("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="settings-shell">
      <div className="settings-wrap">
        <header className="settings-topbar">
          <a className="settings-brand" href="/">AUREVEX</a>
          <a className="settings-back" href="/">← Back to trading</a>
        </header>
        <div>
          <span className="section-label">ACCOUNT PREFERENCES</span>
          <h1 className="settings-heading">Settings</h1>
          <p className="settings-intro">Manage your security and trading workspace appearance.</p>
        </div>

        <div className="settings-grid">
          <section className="settings-card">
            <h2>Appearance</h2>
            <p>Choose the display theme used across your dashboard and settings. Your choice is saved to your account.</p>
            <div className="theme-options" role="group" aria-label="Choose theme">
              <button type="button" className="theme-option" aria-pressed={theme === "DARK"} onClick={() => void changeTheme("DARK")} disabled={themeSaving}>
                <span className="theme-swatch" aria-hidden="true" />
                <strong>Dark</strong>
              </button>
              <button type="button" className="theme-option" aria-pressed={theme === "LIGHT"} onClick={() => void changeTheme("LIGHT")} disabled={themeSaving}>
                <span className="theme-swatch light" aria-hidden="true" />
                <strong>Light</strong>
              </button>
            </div>
            <p className="settings-note">{themeSaving ? "Saving appearance…" : themeMessage || `Current theme: ${theme.toLowerCase()}.`}</p>
          </section>

          <section className="settings-card">
            <h2>Change password</h2>
            <p>Use a unique password with at least 10 characters to help secure your account.</p>
            <form onSubmit={submit}>
              <label htmlFor="current-password">Current password</label>
              <input className="settings-input" id="current-password" type="password" autoComplete="current-password" required maxLength={72} value={current} onChange={(event) => setCurrent(event.target.value)} />
              <label htmlFor="new-password">New password</label>
              <input className="settings-input" id="new-password" type="password" autoComplete="new-password" required minLength={10} maxLength={72} value={password} onChange={(event) => setPassword(event.target.value)} />
              <label htmlFor="confirm-password">Confirm new password</label>
              <input className="settings-input" id="confirm-password" type="password" autoComplete="new-password" required minLength={10} maxLength={72} value={confirm} onChange={(event) => setConfirm(event.target.value)} />
              {error && <p className="settings-feedback error" role="alert">{error}</p>}
              {message && <p className="settings-feedback success" role="status">{message}</p>}
              <button className="settings-submit" type="submit" disabled={saving}>{saving ? "Updating…" : "Update password"}</button>
            </form>
            <p className="settings-note">Passwords are stored as secure hashes.</p>
          </section>
        </div>
      </div>
    </main>
  );
}
