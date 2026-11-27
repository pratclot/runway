import React, { useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api, fmtMoney } from '../api';
import DatePicker from './DatePicker';

export default function Cashflows({ cashflows, cards = [], currencies, baseCurrency, onRefresh, onError, t }) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const [editingId, setEditingId] = useState(null);
  const [editingIsActive, setEditingIsActive] = useState(true);
  const [form, setForm] = useState({
    name: '',
    kind: 'expense',
    amount: '',
    currency: baseCurrency,
    frequency: 'monthly',
    start_date: todayIso,
    day_of_month: '',
    category: '',
    payment_method: 'cash',
    credit_card_id: '',
  });

  const curOptions = Array.from(new Set([baseCurrency, ...currencies]));
  const cardsById = Object.fromEntries(cards.map((c) => [c.id, c]));

  function startEdit(item) {
    setEditingId(item.id);
    setEditingIsActive(Boolean(item.is_active));
    const hasSpecificCard = item.credit_card_id != null;
    setForm({
      name: item.name,
      kind: item.kind,
      amount: String(item.amount),
      currency: item.currency,
      frequency: item.frequency,
      start_date: item.start_date || todayIso,
      day_of_month: item.day_of_month != null ? String(item.day_of_month) : '',
      category: item.category || '',
      payment_method: hasSpecificCard || item.payment_method === 'cc' ? 'cc' : 'cash',
      credit_card_id: hasSpecificCard ? String(item.credit_card_id) : '',
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setEditingIsActive(true);
    setForm({
      name: '',
      kind: 'expense',
      amount: '',
      currency: baseCurrency,
      frequency: 'monthly',
      start_date: todayIso,
      day_of_month: '',
      category: '',
      payment_method: 'cash',
      credit_card_id: '',
    });
  }

  async function saveItem(e) {
    e.preventDefault();
    try {
      const ccId = form.kind === 'expense' && form.credit_card_id !== '' ? parseInt(form.credit_card_id, 10) : null;
      const payMethod = form.kind === 'expense' && (form.payment_method === 'cc' || ccId !== null) ? 'cc' : 'cash';
      const payload = {
        ...form,
        amount: parseFloat(form.amount || 0),
        day_of_month: form.day_of_month !== '' ? parseInt(form.day_of_month, 10) : null,
        payment_method: payMethod,
        credit_card_id: ccId,
        is_active: editingId !== null ? editingIsActive : true,
      };
      if (editingId !== null) {
        await api.updateCashflow(editingId, payload);
      } else {
        await api.createCashflow(payload);
      }
      cancelEdit();
      await onRefresh();
    } catch (err) {
      onError(err.message);
    }
  }

  async function toggleActive(item) {
    try {
      await api.updateCashflow(item.id, { ...item, is_active: !item.is_active });
      await onRefresh();
    } catch (err) {
      onError(err.message);
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <h2 className="card-title">{t('cashflowsTitle')}</h2>
        <span className="kpi-sub">{t('cashflowsSub')}</span>
      </div>

      <form onSubmit={saveItem} className="form-grid" style={{ marginBottom: 18 }}>
        <div className="field">
          <label>{t('nameLabel')}</label>
          <input className="input" required placeholder={t('cashflowPlaceholder')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="field">
          <label>{t('kindLabel')}</label>
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            <option value="expense">{t('expense')}</option>
            <option value="income">{t('income')}</option>
          </select>
        </div>
        <div className="field">
          <label>{t('amount')}</label>
          <input className="input" type="number" step="0.01" min="0" required placeholder="0.00" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        </div>
        <div className="field">
          <label>{t('currency')}</label>
          <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
            {curOptions.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="field">
          <label>{t('frequency')}</label>
          <select value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}>
            <option value="monthly">{t('freqMonthly')}</option>
            <option value="biweekly">{t('freqBiweekly')}</option>
            <option value="weekly">{t('freqWeekly')}</option>
            <option value="yearly">{t('freqYearly')}</option>
            <option value="one_off">{t('freqOneOff')}</option>
          </select>
        </div>
        <div className="field">
          <label>{t('startDate')}</label>
          <DatePicker value={form.start_date} onChange={(v) => setForm({ ...form, start_date: v })} t={t} required />
        </div>
        {form.frequency === 'monthly' && (
          <div className="field">
            <label>{t('dayOfMonth')}</label>
            <input className="input" type="number" min="-1" max="31" placeholder={t('optional')} value={form.day_of_month} onChange={(e) => setForm({ ...form, day_of_month: e.target.value })} />
          </div>
        )}
        <div className="field">
          <label>{t('category')}</label>
          <input className="input" placeholder={t('categoryPlaceholder')} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
        </div>
        {form.kind === 'expense' && (
          <div className="field">
            <label>{t('paidWith')}</label>
            <select
              value={form.credit_card_id !== '' ? `card:${form.credit_card_id}` : form.payment_method}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('card:')) {
                  setForm({ ...form, payment_method: 'cc', credit_card_id: v.slice(5) });
                } else {
                  setForm({ ...form, payment_method: v, credit_card_id: '' });
                }
              }}
            >
              <option value="cash">{t('liveCash')}</option>
              <option value="cc">{t('anyCard')}</option>
              {cards.map((c) => (
                <option key={c.id} value={`card:${c.id}`}>{c.name} ({c.currency})</option>
              ))}
            </select>
          </div>
        )}
        <div className="field" style={{ display: 'flex', alignItems: 'flex-end', gap: 6 }}>
          <button type="submit" className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }}>
            {editingId !== null ? <><Check size={15} /> {t('save')}</> : <><Plus size={15} /> {t('addItem')}</>}
          </button>
          {editingId !== null && (
            <button type="button" className="btn" onClick={cancelEdit} title={t('cancelEdit')}>
              <X size={15} />
            </button>
          )}
        </div>
      </form>

      <table>
        <thead>
          <tr>
            <th>{t('colName')}</th>
            <th>{t('colKind')}</th>
            <th>{t('amount')}</th>
            <th>{t('colSchedule')}</th>
            <th>{t('colActive')}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {cashflows.map((item) => {
            const freqLabels = {
              monthly: t('freqMonthly'),
              biweekly: t('freqBiweekly'),
              weekly: t('freqWeekly'),
              yearly: t('freqYearly'),
              one_off: t('freqOneOff'),
            };
            return (
              <tr key={item.id} style={{ opacity: item.is_active ? 1 : 0.5 }}>
                <td>
                  <strong>{item.name}</strong>
                  {item.category && <div className="text-muted" style={{ fontSize: 11.5 }}>{item.category}</div>}
                </td>
                <td>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span className={`pill ${item.kind === 'income' ? 'pill-income' : 'pill-expense'}`}>
                      {item.kind === 'income' ? t('kindIncome') : t('kindExpense')}
                    </span>
                    {item.kind === 'expense' && item.credit_card_id && cardsById[item.credit_card_id] && (
                      <span className="pill pill-cc">{cardsById[item.credit_card_id].name}</span>
                    )}
                    {item.kind === 'expense' && !item.credit_card_id && item.payment_method === 'cc' && (
                      <span className="pill pill-cc">{t('anyCardShort')}</span>
                    )}
                  </div>
                </td>
                <td className={item.kind === 'income' ? 'text-emerald' : 'text-rose'}>
                  {item.kind === 'income' ? '+' : '−'}{fmtMoney(item.amount, item.currency)}
                </td>
                <td>
                  {freqLabels[item.frequency] || item.frequency}
                  <div className="text-muted" style={{ fontSize: 11.5 }}>
                    {t('fromDate')} {item.start_date}{item.day_of_month ? ` · ${t('dayPrefix').toLowerCase()} ${item.day_of_month === -1 ? t('lastDay') : item.day_of_month}` : ''}
                  </div>
                </td>
                <td>
                  <button className="btn btn-sm" onClick={() => toggleActive(item)}>
                    {item.is_active ? t('statusOn') : t('statusPaused')}
                  </button>
                </td>
                <td style={{ textAlign: 'right' }}>
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <button className="btn btn-sm" onClick={() => startEdit(item)}>
                      <Pencil size={14} />
                    </button>
                    <button className="btn btn-danger btn-sm" onClick={async () => { await api.deleteCashflow(item.id); await onRefresh(); }}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
          {cashflows.length === 0 && (
            <tr><td colSpan={6} className="text-muted">{t('noCashflows')}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
