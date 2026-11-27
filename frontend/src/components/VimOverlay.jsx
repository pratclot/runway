import React, { useEffect, useRef } from 'react';
import { Keyboard, Terminal, X } from 'lucide-react';

export function VimStatusBar({
  mode,
  commandText,
  onCommandChange,
  onCommandSubmit,
  onCommandCancel,
  pendingKeys,
  activeTab,
  activeBranch,
  onOpenHelp,
  onOpenCommand,
}) {
  const inputRef = useRef(null);

  useEffect(() => {
    if (mode === 'command') {
      inputRef.current?.focus();
    }
  }, [mode]);

  const modeClass =
    mode === 'insert'
      ? 'vim-mode-insert'
      : mode === 'command'
        ? 'vim-mode-command'
        : 'vim-mode-normal';

  return (
    <div className="vim-statusbar" role="status" aria-label="VIM mode status bar">
      <div className="vim-statusbar-left">
        <span className={`vim-mode-badge ${modeClass}`}>
          {mode.toUpperCase()}
        </span>

        {mode === 'command' ? (
          <form
            className="vim-cmd-form"
            onSubmit={(e) => {
              e.preventDefault();
              onCommandSubmit();
            }}
          >
            <span className="vim-cmd-prefix">:</span>
            <input
              ref={inputRef}
              type="text"
              className="vim-cmd-input"
              value={commandText}
              onChange={(e) => onCommandChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  onCommandCancel();
                }
              }}
              placeholder="dash | cal | acc | cf | set | 30..365 | branch <name> | history | help"
              aria-label="VIM command input"
            />
          </form>
        ) : (
          <span className="vim-meta">
            <span>{activeTab}</span>
            <span className="vim-sep">·</span>
            <span>branch:{activeBranch}</span>
          </span>
        )}
      </div>

      <div className="vim-statusbar-right">
        {pendingKeys && (
          <span className="vim-pending" title="Pending key sequence">
            {pendingKeys}
          </span>
        )}
        <button
          type="button"
          className="vim-hint-btn"
          onClick={onOpenCommand}
          title="Open command line (:)"
        >
          <Terminal size={12} />
          <span>:cmd</span>
        </button>
        <button
          type="button"
          className="vim-hint-btn"
          onClick={onOpenHelp}
          title="VIM keybindings (?)"
        >
          <Keyboard size={12} />
          <span>? keys</span>
        </button>
      </div>
    </div>
  );
}

const KEY_SECTIONS = [
  {
    title: 'Navigation & Modes',
    items: [
      ['1 – 5', 'Switch tab (Dashboard, Calendar, Accounts, Cashflows, Settings)'],
      ['gt / gT', 'Next / previous tab'],
      ['i', 'Focus first input on current view (Insert mode)'],
      ['Esc', 'Exit Insert / Command mode, or close modals'],
      [':', 'Open command bar (:cal, :30, :branch foo, :history, :q)'],
      ['?', 'Toggle this keybindings help'],
    ],
  },
  {
    title: 'Scrolling & Motions',
    items: [
      ['j / k', 'Scroll down / up (supports counts, e.g. 5j)'],
      ['Ctrl+d / Ctrl+u', 'Half-page down / up'],
      ['gg / G', 'Jump to top / bottom of page'],
    ],
  },
  {
    title: 'Dashboard',
    items: [
      ['h / l', 'Move selected date cursor left / right on chart'],
      ['H / L', 'Pan chart window left / right'],
      ['[ / ]', 'Decrease / increase horizon (30d – 365d)'],
      ['t', 'Reset chart window to Today'],
      ['w / m', 'Toggle Week / Month gridlines'],
    ],
  },
  {
    title: 'Calendar',
    items: [
      ['h / l', 'Previous / next day'],
      ['j / k', 'Previous / next week (-7d / +7d)'],
      ['H / L or [ / ]', 'Previous / next month'],
      ['t', 'Jump to Today'],
    ],
  },
  {
    title: 'Branches & App',
    items: [
      ['b', 'Toggle new What-If branch form'],
      ['gh', 'Toggle commit history & rollback'],
      ['gl', 'Cycle language (or :en, :ru, :es, :de, :fr, :pt, :zh, :ja, :uk)'],
      ['r', 'Refresh all data'],
    ],
  },
];

export function VimHelpModal({ onClose }) {
  return (
    <div className="vim-modal-backdrop" onClick={onClose}>
      <div className="vim-modal card" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="VIM Keybindings">
        <div className="card-header" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Keyboard size={18} className="text-accent" />
            <h2 className="card-title">VIM Controls</h2>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close help">
            <X size={15} />
          </button>
        </div>

        <div className="vim-help-grid">
          {KEY_SECTIONS.map((sec) => (
            <div key={sec.title} className="vim-help-section">
              <div className="vim-help-title">{sec.title}</div>
              <div className="vim-help-list">
                {sec.items.map(([keys, desc]) => (
                  <div key={keys} className="vim-help-row">
                    <kbd className="vim-kbd">{keys}</kbd>
                    <span className="vim-help-desc">{desc}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
