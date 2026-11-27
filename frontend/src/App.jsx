import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Calendar, CreditCard, GitBranch, GitMerge, Globe, History, LayoutDashboard, Plus, Repeat, RotateCcw, Settings, Trash2, Wallet } from 'lucide-react';
import { api, fmtMoney } from './api';
import { LANGUAGES, useT } from './i18n';
import Dashboard from './components/Dashboard';
import CalendarView from './components/CalendarView';
import AccountsCards from './components/AccountsCards';
import Cashflows from './components/Cashflows';
import SettingsBackup from './components/SettingsBackup';
import { VimHelpModal, VimStatusBar } from './components/VimOverlay';

const TABS = [
  { id: 'dashboard', labelKey: 'tabDashboard', icon: LayoutDashboard },
  { id: 'calendar', labelKey: 'tabCalendar', icon: Calendar },
  { id: 'accounts', labelKey: 'tabAccounts', icon: CreditCard },
  { id: 'cashflows', labelKey: 'tabCashflows', icon: Repeat },
  { id: 'settings', labelKey: 'tabSettings', icon: Settings },
];

export default function App() {
  const [lang, setLang] = useState(() => localStorage.getItem('runway_lang') || 'ru');
  const t = useT(lang);
  const [tab, setTab] = useState('dashboard');
  const [horizonDays, setHorizonDays] = useState(30);
  const [projection, setProjection] = useState(null);
  const [eventsProjection, setEventsProjection] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [cards, setCards] = useState([]);
  const [cashflows, setCashflows] = useState([]);
  const [settings, setSettings] = useState(null);
  const [branchState, setBranchState] = useState({ active_branch: 'main', branches: [], commits: [] });
  const [branchCompare, setBranchCompare] = useState(null);
  const [creatingBranch, setCreatingBranch] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [showDiffDetails, setShowDiffDetails] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [vimMode, setVimMode] = useState('normal');
  const [vimCmd, setVimCmd] = useState('');
  const [showVimHelp, setShowVimHelp] = useState(false);
  const [vimPending, setVimPending] = useState('');
  const vimBufRef = useRef({ count: '', pending: '' });

  const refreshAll = useCallback(async (h = horizonDays) => {
    try {
      setError('');
      const [proj, fullProj, accs, crds, cfs, sett, brState] = await Promise.all([
        api.getProjection(h),
        api.getProjection(365),
        api.listAccounts(),
        api.listCards(),
        api.listCashflows(),
        api.getSettings(),
        api.listBranches(),
      ]);
      setProjection(proj);
      setEventsProjection(fullProj);
      setAccounts(accs);
      setCards(crds);
      setCashflows(cfs);
      setSettings(sett);
      setBranchState(brState);

      if (brState?.active_branch && brState.active_branch !== 'main') {
        const cmp = await api.compareBranches('main', brState.active_branch, 365);
        setBranchCompare(cmp);
      } else {
        setBranchCompare(null);
        setShowDiffDetails(false);
      }
    } catch (err) {
      setError(err.message);
    }
  }, [horizonDays]);

  useEffect(() => {
    refreshAll(horizonDays);
  }, [horizonDays, refreshAll]);

  const currencies = (settings?.fx_rates || []).map((r) => r.currency);
  const baseCurrency = settings?.base_currency || 'RUB';
  const activeBranch = branchState?.active_branch || 'main';
  const isWhatIf = activeBranch !== 'main';

  async function handleCheckout(name) {
    try {
      setError('');
      setNotice('');
      await api.checkoutBranch(name);
      await refreshAll(horizonDays);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleCreateBranch(e) {
    e.preventDefault();
    const clean = newBranchName.trim();
    if (!clean) return;
    try {
      setError('');
      await api.createBranch(clean, activeBranch, true);
      setNewBranchName('');
      setCreatingBranch(false);
      setNotice(`Checked out new branch "${clean}"`);
      await refreshAll(horizonDays);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleMergeToMain() {
    try {
      setError('');
      await api.mergeBranch(activeBranch, 'main');
      setNotice(`Merged "${activeBranch}" into "main"`);
      await refreshAll(horizonDays);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDeleteCurrentBranch() {
    const toDelete = activeBranch;
    if (toDelete === 'main') return;
    try {
      setError('');
      await api.checkoutBranch('main');
      await api.deleteBranch(toDelete);
      setNotice(`Deleted branch "${toDelete}"`);
      await refreshAll(horizonDays);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRollback(commitHash, message) {
    if (!window.confirm(`Rollback "${activeBranch}" to commit ${commitHash.slice(0, 8)} ("${message}")?`)) {
      return;
    }
    try {
      setError('');
      await api.resetBranch(commitHash, activeBranch);
      setNotice(`Rolled back "${activeBranch}" to ${commitHash.slice(0, 8)}`);
      await refreshAll(horizonDays);
    } catch (err) {
      setError(err.message);
    }
  }

  function selectLang(next) {
    setLang(next);
    localStorage.setItem('runway_lang', next);
  }

  function toggleLang() {
    const codes = LANGUAGES.map((l) => l.code);
    const idx = codes.indexOf(lang);
    const next = codes[(idx + 1) % codes.length];
    selectLang(next);
  }

  async function executeVimCommand(raw) {
    const trimmed = raw.trim();
    setVimMode('normal');
    setVimCmd('');
    if (!trimmed) return;

    const [cmdRaw, ...rest] = trimmed.split(/\s+/);
    const cmd = cmdRaw.toLowerCase();
    const arg = rest.join(' ').trim();

    if (['d', 'dash', 'dashboard'].includes(cmd)) setTab('dashboard');
    else if (['c', 'cal', 'calendar'].includes(cmd)) setTab('calendar');
    else if (['a', 'acc', 'accounts', 'cards'].includes(cmd)) setTab('accounts');
    else if (['e', 'cf', 'cashflows', 'income', 'expenses'].includes(cmd)) setTab('cashflows');
    else if (['s', 'set', 'settings', 'backup'].includes(cmd)) setTab('settings');
    else if (['30', '60', '90', '180', '365'].includes(cmd)) {
      setHorizonDays(Number(cmd));
      setTab('dashboard');
    } else if (cmd === 'lang') toggleLang();
    else if (LANGUAGES.some((l) => l.code === cmd)) {
      selectLang(cmd);
    } else if (cmd === 'history' || cmd === 'hist') setShowHistory((v) => !v);
    else if (cmd === 'refresh' || cmd === 'r') refreshAll(horizonDays);
    else if (cmd === 'help' || cmd === 'h' || cmd === '?') setShowVimHelp(true);
    else if (cmd === 'q' || cmd === 'quit' || cmd === 'close') {
      setShowVimHelp(false);
      setShowHistory(false);
      setCreatingBranch(false);
    } else if ((cmd === 'branch' || cmd === 'br') && arg) {
      try {
        setError('');
        await api.createBranch(arg, activeBranch, true);
        setNotice(`Checked out new branch "${arg}"`);
        await refreshAll(horizonDays);
      } catch (err) {
        setError(err.message);
      }
    } else if ((cmd === 'co' || cmd === 'checkout') && arg) {
      await handleCheckout(arg);
    } else {
      setError(`Unknown VIM command: :${trimmed}`);
    }
  }

  useEffect(() => {
    function isEditable(el) {
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    }

    function onFocusIn(e) {
      if (e.target?.classList?.contains('vim-cmd-input')) return;
      if (isEditable(e.target)) {
        setVimMode('insert');
      }
    }

    function onFocusOut(e) {
      if (e.target?.classList?.contains('vim-cmd-input')) return;
      setTimeout(() => {
        const active = document.activeElement;
        if (!isEditable(active)) {
          setVimMode((m) => (m === 'command' ? 'command' : 'normal'));
        }
      }, 0);
    }

    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  useEffect(() => {
    function isEditable(el) {
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    }

    function clearBuf() {
      vimBufRef.current = { count: '', pending: '' };
      setVimPending('');
    }

    function onKeyDown(e) {
      const active = document.activeElement;

      if (e.key === 'Escape') {
        clearBuf();
        if (vimMode === 'command') {
          e.preventDefault();
          setVimMode('normal');
          setVimCmd('');
          return;
        }
        if (isEditable(active)) {
          active.blur();
          setVimMode('normal');
          return;
        }
        if (showVimHelp) {
          setShowVimHelp(false);
          return;
        }
        if (creatingBranch) {
          setCreatingBranch(false);
          return;
        }
        if (showHistory) {
          setShowHistory(false);
        }
        return;
      }

      if (vimMode === 'command' || isEditable(active) || e.metaKey || e.altKey) {
        return;
      }

      if (e.ctrlKey) {
        if (e.key === 'd' || e.key === 'u') {
          e.preventDefault();
          clearBuf();
          const half = Math.round(window.innerHeight * 0.5);
          window.scrollBy({ top: e.key === 'd' ? half : -half, behavior: 'smooth' });
        }
        return;
      }

      if (showVimHelp) {
        if (e.key === '?' || e.key === 'q') {
          e.preventDefault();
          setShowVimHelp(false);
        }
        return;
      }

      const buf = vimBufRef.current;

      // Numeric count prefix (1-9 starts count, 0 extends count)
      if (/^[1-9]$/.test(e.key) || (buf.count !== '' && e.key === '0')) {
        if (buf.pending === '' && buf.count === '' && /^[1-5]$/.test(e.key)) {
          // 1-5 without pending key switches tabs directly
          e.preventDefault();
          clearBuf();
          const idx = Number(e.key) - 1;
          if (TABS[idx]) setTab(TABS[idx].id);
          return;
        }
        e.preventDefault();
        buf.count += e.key;
        setVimPending(`${buf.count}${buf.pending}`);
        return;
      }

      const count = buf.count ? Math.max(1, parseInt(buf.count, 10)) : 1;

      // Multi-key 'g' prefix
      if (buf.pending === 'g') {
        e.preventDefault();
        clearBuf();
        if (e.key === 'g') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (e.key === 't') {
          const curIdx = TABS.findIndex((item) => item.id === tab);
          setTab(TABS[(curIdx + count) % TABS.length].id);
        } else if (e.key === 'T') {
          const curIdx = TABS.findIndex((item) => item.id === tab);
          setTab(TABS[(curIdx - (count % TABS.length) + TABS.length) % TABS.length].id);
        } else if (e.key === 'h') {
          setShowHistory((v) => !v);
        } else if (e.key === 'l') {
          toggleLang();
        }
        return;
      }

      if (e.key === 'g') {
        e.preventDefault();
        buf.pending = 'g';
        setVimPending(`${buf.count}g`);
        return;
      }

      clearBuf();

      if (e.key === ':') {
        e.preventDefault();
        setVimMode('command');
        setVimCmd('');
      } else if (e.key === '?') {
        e.preventDefault();
        setShowVimHelp(true);
      } else if (e.key === 'G') {
        e.preventDefault();
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
      } else if (e.key === 'i') {
        const firstInput = document.querySelector('main input:not([type="hidden"]):not([disabled]), main select:not([disabled]), main textarea:not([disabled])');
        if (firstInput) {
          e.preventDefault();
          firstInput.focus();
        }
      } else if (e.key === 'r') {
        e.preventDefault();
        refreshAll(horizonDays);
      } else if (e.key === 'b') {
        e.preventDefault();
        setCreatingBranch((v) => !v);
      } else if ((e.key === 'j' || e.key === 'k') && tab !== 'calendar') {
        e.preventDefault();
        const delta = (e.key === 'j' ? 1 : -1) * 90 * count;
        window.scrollBy({ top: delta, behavior: 'smooth' });
      } else if (['h', 'l', 'j', 'k', 'H', 'L', '[', ']', 't', 'w', 'm'].includes(e.key)) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('runway-vim', { detail: { key: e.key, count } }));
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeBranch, creatingBranch, horizonDays, lang, refreshAll, showHistory, showVimHelp, tab, vimMode]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <Wallet size={20} className="text-accent" />
          <span>Runway</span>
          <span className="brand-badge">{t('brandBadge')}</span>
        </div>

        <nav className="nav-tabs">
          {TABS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-tab ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={15} />
                {t(item.labelKey)}
              </button>
            );
          })}
          <div
            className="nav-tab"
            title="Language"
            style={{ marginLeft: 4, gap: 5, cursor: 'default' }}
          >
            <Globe size={15} />
            <select
              className="branch-select"
              value={lang}
              onChange={(e) => selectLang(e.target.value)}
              aria-label="Language"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label} — {l.name}
                </option>
              ))}
            </select>
          </div>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              marginLeft: 8,
              padding: '4px 8px',
              borderRadius: 8,
              border: `1px solid ${isWhatIf ? 'rgba(245, 158, 11, 0.55)' : 'var(--border)'}`,
              background: isWhatIf ? 'rgba(245, 158, 11, 0.12)' : 'var(--surface-2, rgba(148,163,184,0.08))',
            }}
          >
            <GitBranch size={14} style={{ color: isWhatIf ? '#f59e0b' : 'var(--accent)' }} />
            <select
              className="branch-select"
              value={activeBranch}
              onChange={(e) => handleCheckout(e.target.value)}
              aria-label="Active Dolt branch"
            >
              {(branchState.branches.length > 0 ? branchState.branches : [{ name: activeBranch }]).map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setCreatingBranch((v) => !v)}
              title="New what-if branch"
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--muted)',
                cursor: 'pointer',
                display: 'inline-flex',
                padding: 2,
              }}
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              title="Commit history & rollback"
              style={{
                background: showHistory ? 'rgba(56, 189, 248, 0.16)' : 'transparent',
                border: 'none',
                borderRadius: 4,
                color: showHistory ? 'var(--accent)' : 'var(--muted)',
                cursor: 'pointer',
                display: 'inline-flex',
                padding: 2,
              }}
            >
              <History size={14} />
            </button>
          </div>
        </nav>
      </header>

      <main className="main-content">
        {showHistory && (
          <div className="card" style={{ marginBottom: 14, padding: '12px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <History size={16} className="text-accent" />
                <strong>Commit History — <code>{activeBranch}</code></strong>
              </div>
              <button type="button" className="btn btn-ghost" style={{ padding: '2px 8px', fontSize: 12 }} onClick={() => setShowHistory(false)}>
                Close
              </button>
            </div>
            {(branchState.commits || []).length === 0 ? (
              <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>No commits yet.</p>
            ) : (
              <div style={{ maxHeight: 220, overflowY: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Commit</th>
                      <th>Message</th>
                      <th>Date</th>
                      <th style={{ textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {branchState.commits.map((c, idx) => (
                      <tr key={c.commit_hash}>
                        <td><code>{c.commit_hash.slice(0, 8)}</code></td>
                        <td>{c.message}</td>
                        <td className="text-muted" style={{ fontSize: 12 }}>
                          {c.date ? new Date(c.date).toLocaleString() : ''}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {idx === 0 ? (
                            <span className="text-muted" style={{ fontSize: 12 }}>HEAD</span>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-ghost"
                              style={{ padding: '3px 8px', fontSize: 12 }}
                              onClick={() => handleRollback(c.commit_hash, c.message)}
                            >
                              <RotateCcw size={12} /> Rollback
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {creatingBranch && (
          <form
            onSubmit={handleCreateBranch}
            className="card"
            style={{ marginBottom: 14, display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px' }}
          >
            <GitBranch size={16} style={{ color: '#f59e0b', flexShrink: 0 }} />
            <span style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
              Branch from <strong>{activeBranch}</strong>:
            </span>
            <input
              type="text"
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              placeholder="e.g. buy-car or japan-trip"
              autoFocus
              style={{ flex: 1, maxWidth: 260 }}
            />
            <button type="submit" className="btn btn-primary">Create &amp; Checkout</button>
            <button type="button" className="btn btn-ghost" onClick={() => setCreatingBranch(false)}>Cancel</button>
          </form>
        )}

        {isWhatIf && (
          <div
            className="alert"
            style={{
              background: 'rgba(245, 158, 11, 0.1)',
              borderColor: 'rgba(245, 158, 11, 0.4)',
              color: '#fde68a',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <GitBranch size={16} />
                <span>
                  What-If Branch: <strong>{activeBranch}</strong>
                </span>
                {branchCompare && (
                  <span style={{ fontSize: 12.5, opacity: 0.9 }}>
                    vs <code>main</code> · Daily Safe:{' '}
                    <strong>
                      {branchCompare.deltas.daily_safe_to_spend >= 0 ? '+' : ''}
                      {fmtMoney(branchCompare.deltas.daily_safe_to_spend, baseCurrency)}
                    </strong>
                    {' '}· 365d End:{' '}
                    <strong>
                      {branchCompare.deltas.ending_balance >= 0 ? '+' : ''}
                      {fmtMoney(branchCompare.deltas.ending_balance, baseCurrency)}
                    </strong>
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {branchCompare && (
                  <button type="button" className="btn btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => setShowDiffDetails((v) => !v)}>
                    {showDiffDetails ? 'Hide Diff' : `Diff (${branchCompare.diffs.length})`}
                  </button>
                )}
                <button type="button" className="btn btn-primary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={handleMergeToMain}>
                  <GitMerge size={13} /> Merge → main
                </button>
                <button type="button" className="btn btn-ghost" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => handleCheckout('main')}>
                  Back to main
                </button>
                <button type="button" className="btn btn-ghost" style={{ padding: '4px 10px', fontSize: 12, color: '#fda4af' }} onClick={handleDeleteCurrentBranch}>
                  <Trash2 size={13} /> Delete
                </button>
              </div>
            </div>

            {showDiffDetails && branchCompare && (
              <div style={{ borderTop: '1px solid rgba(245, 158, 11, 0.25)', paddingTop: 8, fontSize: 12.5 }}>
                {branchCompare.diffs.length === 0 ? (
                  <span>No data changes compared to <code>main</code> yet.</span>
                ) : (
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {branchCompare.diffs.map((d, idx) => (
                      <li key={idx}>
                        <strong>[{d.diff_type}]</strong> <code>{d.table}</code>: {d.label}
                        {d.changes.length > 0 && ` (${d.changes.join(', ')})`}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
        {error && (
          <div className="alert alert-critical">
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="alert" style={{ background: 'rgba(34,197,94,0.12)', borderColor: 'rgba(34,197,94,0.35)', color: '#86efac' }}>
            <span>{notice}</span>
          </div>
        )}

        {tab === 'dashboard' && (
          <Dashboard
            projection={projection}
            eventsSeries={eventsProjection?.daily_series}
            compareData={branchCompare}
            horizonDays={horizonDays}
            onHorizonChange={(d) => setHorizonDays(d)}
            t={t}
          />
        )}

        {tab === 'calendar' && <CalendarView projection={projection} lang={lang} t={t} />}

        {tab === 'accounts' && (
          <AccountsCards
            accounts={accounts}
            cards={cards}
            currencies={currencies}
            baseCurrency={baseCurrency}
            onRefresh={() => refreshAll(horizonDays)}
            onError={(msg) => setError(msg)}
            t={t}
          />
        )}

        {tab === 'cashflows' && (
          <Cashflows
            cashflows={cashflows}
            cards={cards}
            currencies={currencies}
            baseCurrency={baseCurrency}
            onRefresh={() => refreshAll(horizonDays)}
            onError={(msg) => setError(msg)}
            t={t}
          />
        )}

        {tab === 'settings' && (
          <SettingsBackup
            settings={settings}
            onRefresh={() => refreshAll(horizonDays)}
            onError={(msg) => { setNotice(''); setError(msg); }}
            onNotice={(msg) => { setError(''); setNotice(msg); }}
            t={t}
          />
        )}
      </main>

      <VimStatusBar
        mode={vimMode}
        commandText={vimCmd}
        onCommandChange={setVimCmd}
        onCommandSubmit={() => executeVimCommand(vimCmd)}
        onCommandCancel={() => {
          setVimMode('normal');
          setVimCmd('');
        }}
        pendingKeys={vimPending}
        activeTab={tab}
        activeBranch={activeBranch}
        onOpenHelp={() => setShowVimHelp(true)}
        onOpenCommand={() => {
          setVimMode('command');
          setVimCmd('');
        }}
      />

      {showVimHelp && <VimHelpModal onClose={() => setShowVimHelp(false)} />}
    </div>
  );
}
