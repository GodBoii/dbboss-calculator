"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { usePWAUpdate } from "@/hooks/usePWAUpdate";
import { ANALYSIS_MARKET_URLS } from "@/lib/analysis-markets";
import { APP_VERSION } from "@/lib/app-version";
import BetFormatConverter from "@/components/BetFormatConverter";

interface ProfilePanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function ProfilePanel({ isOpen, onClose }: ProfilePanelProps) {
  const {
    updateAvailable,
    isChecking,
    isUpdating,
    checkForUpdate,
    installUpdate,
  } = usePWAUpdate();
  const [toast, setToast] = useState<string | null>(null);
  const [formatterOpen, setFormatterOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open === isOpen) return;
    if (isOpen) dialog.showModal();
    else dialog.close();
  }, [isOpen]);

  // Declared before effects so it can be referenced in them
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  }, []);

  useEffect(() => {
    if (updateAvailable) {
      // setTimeout keeps setState in a callback, not synchronously in the effect body
      const t = window.setTimeout(
        () => showToast("🎉 New update available!"),
        0,
      );
      return () => window.clearTimeout(t);
    }
  }, [updateAvailable, showToast]);

  const handleCheckUpdate = async () => {
    const result = await checkForUpdate();
    if (result === "current") showToast("✓ You're on the latest version");
    if (result === "installing") showToast("Downloading an update…");
    if (result === "unsupported") showToast("Updates are unavailable in this browser.");
    if (result === "failed") showToast("Couldn’t check for updates. Try again.");
  };

  const haptic = (ms = 8) => {
    if ("vibrate" in navigator) navigator.vibrate(ms);
  };

  return (
    <>
      <dialog
        ref={dialogRef}
        id="profile-settings"
        className="app-dialog profile-panel"
        aria-labelledby="profile-settings-title"
        onCancel={(event) => {
          event.preventDefault();
          onClose();
        }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX >= bounds.right ||
              event.clientY < bounds.top || event.clientY >= bounds.bottom) {
            haptic();
            onClose();
          }
        }}
      >
        {/* Header */}
        <div className="profile-panel-header">
          <div className="profile-avatar">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/lakshmi-boss-192.png"
              alt="Lakshmi Boss logo"
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                borderRadius: "11px",
              }}
            />
          </div>
          <div className="profile-header-info">
            <h2 id="profile-settings-title" className="profile-name">Profile &amp; Settings</h2>
            <span className="profile-version">v{APP_VERSION} - PWA</span>
          </div>
          <button
            className="profile-close-btn"
            onClick={() => {
              haptic();
              onClose();
            }}
            aria-label="Close"
          >
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path
                d="M4 4L14 14M14 4L4 14"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <div className="profile-divider" />

        <div className="profile-section-label">Bet Tools</div>
        <button
          type="button"
          className="profile-bet-generator"
          aria-haspopup="dialog"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            haptic(12);
            setFormatterOpen(true);
          }}
        >
          <span className="profile-bet-generator-icon">Aa</span>
          <span>
            <strong>Generate Formatted Bets</strong>
            <small>Paste, restyle, verify and copy</small>
          </span>
          <span className="profile-bet-generator-arrow">›</span>
        </button>

        <div className="profile-divider" style={{ margin: "14px 0 8px" }} />

        {/* Updates */}
        <div className="profile-section-label">App Updates</div>

        {updateAvailable ? (
          <button
            className="profile-menu-item profile-menu-item--accent"
            onClick={() => {
              haptic(15);
              installUpdate();
            }}
            disabled={isUpdating}
          >
            <span className="profile-item-icon">{isUpdating ? "⟳" : "⬇️"}</span>
            <span className="profile-item-text">
              <span className="profile-item-title">
                {isUpdating ? "Updating…" : "Install Update"}
              </span>
              <span className="profile-item-sub">
                New version ready to install
              </span>
            </span>
            {!isUpdating && <span className="profile-item-badge">NEW</span>}
          </button>
        ) : (
          <button
            className="profile-menu-item"
            onClick={() => {
              haptic();
              handleCheckUpdate();
            }}
            disabled={isChecking}
          >
            <span className="profile-item-icon">{isChecking ? "⟳" : "🔄"}</span>
            <span className="profile-item-text">
              <span className="profile-item-title">
                {isChecking ? "Checking…" : "Check for Updates"}
              </span>
              <span className="profile-item-sub">
                Keep the engine up to date
              </span>
            </span>
          </button>
        )}

        <div className="profile-divider" style={{ margin: "8px 0" }} />

        {/* About */}
        <div className="profile-section-label">About</div>
        <div className="profile-about-card">
          <p className="profile-about-text">
            Lakshmi Boss uses a 6-factor Game-Theory engine to forecast Satta Matka
            panels based on operator liability minimization, temporal cycles,
            and liquidity flow analysis.
          </p>
          <div className="profile-stat-row">
            <div className="profile-stat">
              <span className="profile-stat-val">6</span>
              <span className="profile-stat-label">Score Factors</span>
            </div>
            <div className="profile-stat">
              <span className="profile-stat-val">{Object.keys(ANALYSIS_MARKET_URLS).length}</span>
              <span className="profile-stat-label">Markets</span>
            </div>
            <div className="profile-stat">
              <span className="profile-stat-val">&infin;</span>
              <span className="profile-stat-label">Offline Cache</span>
            </div>
          </div>
        </div>

        {toast && <div className="profile-toast">{toast}</div>}
      </dialog>
      <BetFormatConverter isOpen={formatterOpen} onClose={() => setFormatterOpen(false)} />
    </>
  );
}
