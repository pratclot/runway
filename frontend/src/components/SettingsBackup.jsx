import React, { useEffect, useRef, useState } from 'react';
import { Database, Download, Plus, Save, Trash2, Upload } from 'lucide-react';
import { api } from '../api';

export default function SettingsBackup({ settings, onRefresh, onError, onNotice, t }) {
  const [baseCurrency, setBaseCurrency] = useState(settings?.base_currency || 'RUB');
  const [safetyBuffer, setSafetyBuffer] = useState(String(settings?.safety_buffer ?? 0));
  const [newCur, setNewCur] = useState('');
  const [newRate, setNewRate] = useState('');
  const [doltCfg, setDoltCfg] = useState({
    mode: 'local',
    host: '127.0.0.1',
    port: 3307,
    user: 'root',
    password: '',
    database: 'runway',
  });
  const [doltMeta, setDoltMeta] = useState({
    connected: false,
    local_dolt_available: false,
    docker_available: false,
    env_overridden: false,
    error: null,
  });
  const [savingDolt, setSavingDolt] = useState(false);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (settings) {
      setBaseCurrency(settings.base_currency);
      setSafetyBuffer(String(settings.safety_buffer));
    }
  }, [settings]);

  useEffect(() => {
    let active = true;
    api.getDoltBackend()
      .then((res) => {
        if (!active) return;
        setDoltCfg({
          mode: res.mode,
          host: res.host,
          port: res.port,
          user: res.user,
          password: res.password || '',
          database: res.database,
        });
        setDoltMeta({
          connected: res.connected,
          local_dolt_available: res.local_dolt_available,
          docker_available: res.docker_available,
          env_overridden: res.env_overridden,
          error: res.error,
        });
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  async function saveDoltBackend(e) {
    e.preventDefault();
    setSavingDolt(true);
    try {
      const res = await api.updateDoltBackend({
        ...doltCfg,
        port: parseInt(doltCfg.port, 10) || 3307,
      });
      setDoltMeta({
        connected: res.connected,
        local_dolt_available: res.local_dolt_available,
        docker_available: res.docker_available,
        env_overridden: res.env_overridden,
        error: res.error,
      });
      await onRefresh();
      onNotice(t('doltSaved'));
    } catch (err) {
      onError(err.message);
    } finally {
      setSavingDolt(false);
    }
  }

  async function saveGeneral(e) {
    e.preventDefault();
    try {
      await api.updateSettings({
        base_currency: baseCurrency.trim().toUpperCase(),
        safety_buffer: parseFloat(safetyBuffer || 0),
      });
      await onRefresh();
      onNotice(t('settingsSaved'));
    } catch (err) {
      onError(err.message);
    }
  }

  async function saveFx(e) {
    e.preventDefault();
    try {
      await api.upsertFxRate(newCur.trim().toUpperCase(), parseFloat(newRate));
      setNewCur('');
      setNewRate('');
      await onRefresh();
    } catch (err) {
      onError(err.message);
    }
  }

  async function handleRestore(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await api.restoreBackup(file);
      await onRefresh();
      onNotice(t('backupRestored'));
    } catch (err) {
      onError(err.message);
    } finally {
      e.target.value = '';
    }
  }

  return (
    <div className="grid-2">
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{t('generalSettings')}</h2>
        </div>
        <form onSubmit={saveGeneral} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="field">
            <label>{t('baseCurrencyHint')}</label>
            <input className="input" maxLength={6} required value={baseCurrency} onChange={(e) => setBaseCurrency(e.target.value)} />
          </div>
          <div className="field">
            <label>{t('minSafetyBuffer')} ({baseCurrency.toUpperCase()})</label>
            <input className="input" type="number" step="0.01" min="0" required value={safetyBuffer} onChange={(e) => setSafetyBuffer(e.target.value)} />
          </div>
          <button type="submit" className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>
            <Save size={15} /> {t('saveSettings')}
          </button>
        </form>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{t('backupRestore')}</h2>
        </div>
        <p className="text-muted" style={{ fontSize: 13.5, marginTop: 0 }}>
          {t('backupDesc')}
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" onClick={() => api.downloadBackup().catch((err) => setMsg({ type: 'error', text: err.message }))}>
            <Download size={15} /> {t('downloadBackup')}
          </button>
          <button className="btn" onClick={() => fileInputRef.current?.click()}>
            <Upload size={15} /> {t('restoreBackup')}
          </button>
          <input ref={fileInputRef} type="file" accept=".db,.sqlite,.sqlite3" style={{ display: 'none' }} onChange={handleRestore} />
        </div>
      </div>

      <div className="card" style={{ gridColumn: '1 / -1' }}>
        <div className="card-header">
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Database size={16} /> {t('doltBackendTitle')}
          </h2>
          <span className={`badge ${doltMeta.connected ? 'badge-ok' : 'badge-danger'}`}>
            {doltMeta.connected ? t('doltConnected') : t('doltDisconnected')}
          </span>
        </div>

        {doltMeta.env_overridden && (
          <p className="text-muted" style={{ fontSize: 13, marginTop: 0 }}>
            {t('doltEnvOverride')}
          </p>
        )}
        {doltMeta.error && !doltMeta.connected && (
          <p style={{ fontSize: 13, color: 'var(--danger, #f87171)', marginTop: 0 }}>
            {doltMeta.error}
          </p>
        )}

        <form onSubmit={saveDoltBackend} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label>{t('doltMode')}</label>
              <select
                className="input"
                value={doltCfg.mode}
                onChange={(e) => {
                  const mode = e.target.value;
                  setDoltCfg((prev) => ({
                    ...prev,
                    mode,
                    host: mode === 'remote' ? prev.host : '127.0.0.1',
                  }));
                }}
              >
                <option value="local">{t('doltModeLocal')}</option>
                <option value="docker">{t('doltModeDocker')}</option>
                <option value="remote">{t('doltModeRemote')}</option>
              </select>
              {doltCfg.mode === 'local' && !doltMeta.local_dolt_available && (
                <span className="kpi-sub" style={{ color: 'var(--warn, #fbbf24)' }}>{t('doltLocalUnavailable')}</span>
              )}
              {doltCfg.mode === 'docker' && !doltMeta.docker_available && (
                <span className="kpi-sub" style={{ color: 'var(--warn, #fbbf24)' }}>{t('doltDockerUnavailable')}</span>
              )}
            </div>

            {doltCfg.mode === 'remote' && (
              <div className="field">
                <label>{t('doltHost')}</label>
                <input
                  className="input"
                  required
                  value={doltCfg.host}
                  onChange={(e) => setDoltCfg((prev) => ({ ...prev, host: e.target.value }))}
                />
              </div>
            )}

            <div className="field">
              <label>{t('doltPort')}</label>
              <input
                className="input"
                type="number"
                min={1}
                max={65535}
                required
                value={doltCfg.port}
                onChange={(e) => setDoltCfg((prev) => ({ ...prev, port: e.target.value }))}
              />
            </div>

            <div className="field">
              <label>{t('doltDatabase')}</label>
              <input
                className="input"
                required
                value={doltCfg.database}
                onChange={(e) => setDoltCfg((prev) => ({ ...prev, database: e.target.value }))}
              />
            </div>

            {doltCfg.mode === 'remote' && (
              <>
                <div className="field">
                  <label>{t('doltUser')}</label>
                  <input
                    className="input"
                    required
                    value={doltCfg.user}
                    onChange={(e) => setDoltCfg((prev) => ({ ...prev, user: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label>{t('doltPassword')}</label>
                  <input
                    className="input"
                    type="password"
                    value={doltCfg.password}
                    onChange={(e) => setDoltCfg((prev) => ({ ...prev, password: e.target.value }))}
                  />
                </div>
              </>
            )}
          </div>

          <button type="submit" className="btn btn-primary" disabled={savingDolt} style={{ alignSelf: 'flex-start' }}>
            <Save size={15} /> {t('doltSaveConnect')}
          </button>
        </form>
      </div>

      <div className="card" style={{ gridColumn: '1 / -1' }}>
        <div className="card-header">
          <h2 className="card-title">{t('fxTitle', { base: settings?.base_currency || 'RUB' })}</h2>
          <span className="kpi-sub">{t('fxFormula', { base: settings?.base_currency || 'RUB' })}</span>
        </div>

        <form onSubmit={saveFx} className="form-grid" style={{ marginBottom: 16 }}>
          <div className="field">
            <label>{t('currencyCode')}</label>
            <input className="input" required placeholder={t('currencyCodePlaceholder')} maxLength={6} value={newCur} onChange={(e) => setNewCur(e.target.value)} />
          </div>
          <div className="field">
            <label>{t('rateTo')} {settings?.base_currency || 'RUB'}</label>
            <input className="input" type="number" step="0.0001" min="0.0001" required placeholder="0.92" value={newRate} onChange={(e) => setNewRate(e.target.value)} />
          </div>
          <div className="field" style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button type="submit" className="btn btn-primary">
              <Plus size={15} /> {t('addUpdateRate')}
            </button>
          </div>
        </form>

        <table>
          <thead>
            <tr>
              <th>{t('colCurrency')}</th>
              <th>{t('rateTo')} {settings?.base_currency}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {(settings?.fx_rates || []).map((r) => (
              <tr key={r.currency}>
                <td><strong>{r.currency}</strong></td>
                <td>{r.rate_to_base}</td>
                <td style={{ textAlign: 'right' }}>
                  {r.currency !== settings?.base_currency && (
                    <button className="btn btn-danger btn-sm" onClick={async () => { await api.deleteFxRate(r.currency); await onRefresh(); }}>
                      <Trash2 size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
