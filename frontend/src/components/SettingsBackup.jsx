import React, { useEffect, useRef, useState } from 'react';
import { Download, Plus, Save, Trash2, Upload } from 'lucide-react';
import { api } from '../api';

export default function SettingsBackup({ settings, onRefresh, onError, onNotice, t }) {
  const [baseCurrency, setBaseCurrency] = useState(settings?.base_currency || 'RUB');
  const [safetyBuffer, setSafetyBuffer] = useState(String(settings?.safety_buffer ?? 0));
  const [newCur, setNewCur] = useState('');
  const [newRate, setNewRate] = useState('');
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (settings) {
      setBaseCurrency(settings.base_currency);
      setSafetyBuffer(String(settings.safety_buffer));
    }
  }, [settings]);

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
