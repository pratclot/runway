import React, { useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api, fmtMoney } from '../api';
import DatePicker from './DatePicker';

export default function AccountsCards({ accounts, cards, currencies, baseCurrency, onRefresh, onError, t }) {
  const [editingAccId, setEditingAccId] = useState(null);
  const [editingCardId, setEditingCardId] = useState(null);
  const [accForm, setAccForm] = useState({ name: '', account_type: 'checking', bucket: 'spendable', balance: '', currency: baseCurrency, maturity_date: '', daily_interest: '' });
  const [cardForm, setCardForm] = useState({
    name: '',
    currency: baseCurrency,
    statement_balance: '',
    current_balance: '',
    credit_limit: '',
    due_day: '15',
    next_due_date: '',
    cycle_days: '30',
    payoff_mode: 'full_statement',
    minimum_payment: '0',
    custom_payment: '0',
  });
  const [quickBal, setQuickBal] = useState({});
  const [quickCard, setQuickCard] = useState({});

  const curOptions = Array.from(new Set([baseCurrency, ...currencies]));

  function startEditAccount(acc) {
    setEditingAccId(acc.id);
    setAccForm({
      name: acc.name,
      account_type: acc.account_type,
      bucket: acc.bucket,
      balance: String(acc.balance),
      currency: acc.currency,
      maturity_date: acc.maturity_date || '',
      daily_interest: acc.daily_interest ? String(acc.daily_interest) : '',
    });
  }

  function cancelEditAccount() {
    setEditingAccId(null);
    setAccForm({ name: '', account_type: 'checking', bucket: 'spendable', balance: '', currency: baseCurrency, maturity_date: '', daily_interest: '' });
  }

  async function saveAccount(e) {
    e.preventDefault();
    try {
      const payload = {
        ...accForm,
        balance: parseFloat(accForm.balance || 0),
        maturity_date: accForm.maturity_date || null,
        daily_interest: parseFloat(accForm.daily_interest || 0),
      };
      if (editingAccId !== null) {
        await api.updateAccount(editingAccId, payload);
      } else {
        await api.createAccount(payload);
      }
      cancelEditAccount();
      await onRefresh();
    } catch (err) {
      onError(err.message);
    }
  }

  async function saveQuickBalance(id) {
    try {
      await api.patchAccountBalance(id, parseFloat(quickBal[id]));
      setQuickBal((p) => { const n = { ...p }; delete n[id]; return n; });
      await onRefresh();
    } catch (err) {
      onError(err.message);
    }
  }

  function startEditCard(card) {
    setEditingCardId(card.id);
    setCardForm({
      name: card.name,
      currency: card.currency,
      statement_balance: String(card.statement_balance),
      current_balance: String(card.current_balance),
      credit_limit: card.credit_limit ? String(card.credit_limit) : '',
      due_day: card.due_day != null ? String(card.due_day) : '',
      next_due_date: card.next_due_date || '',
      cycle_days: String(card.cycle_days ?? 30),
      payoff_mode: card.payoff_mode,
      minimum_payment: String(card.minimum_payment ?? 0),
      custom_payment: String(card.custom_payment ?? 0),
    });
  }

  function cancelEditCard() {
    setEditingCardId(null);
    setCardForm({
      name: '',
      currency: baseCurrency,
      statement_balance: '',
      current_balance: '',
      credit_limit: '',
      due_day: '15',
      next_due_date: '',
      cycle_days: '30',
      payoff_mode: 'full_statement',
      minimum_payment: '0',
      custom_payment: '0',
    });
  }

  async function saveCard(e) {
    e.preventDefault();
    try {
      const payload = {
        ...cardForm,
        statement_balance: parseFloat(cardForm.statement_balance || 0),
        current_balance: parseFloat(cardForm.current_balance || 0),
        credit_limit: parseFloat(cardForm.credit_limit || 0),
        due_day: cardForm.due_day !== '' ? parseInt(cardForm.due_day, 10) : null,
        next_due_date: cardForm.next_due_date || null,
        cycle_days: parseInt(cardForm.cycle_days || 30, 10),
        minimum_payment: parseFloat(cardForm.minimum_payment || 0),
        custom_payment: parseFloat(cardForm.custom_payment || 0),
      };
      if (editingCardId !== null) {
        await api.updateCard(editingCardId, payload);
      } else {
        await api.createCard(payload);
      }
      cancelEditCard();
      await onRefresh();
    } catch (err) {
      onError(err.message);
    }
  }

  async function saveQuickCard(id, card) {
    try {
      const draft = quickCard[id] || {};
      await api.patchCardBalance(id, {
        statement_balance: draft.statement_balance !== undefined ? parseFloat(draft.statement_balance) : card.statement_balance,
        current_balance: draft.current_balance !== undefined ? parseFloat(draft.current_balance) : card.current_balance,
      });
      setQuickCard((p) => { const n = { ...p }; delete n[id]; return n; });
      await onRefresh();
    } catch (err) {
      onError(err.message);
    }
  }

  const accountTypeLabels = {
    checking: t('typeChecking'),
    savings: t('typeSavings'),
    deposit: t('typeDeposit'),
    yield_account: t('typeYieldAccount'),
    cash: t('typeCash'),
    other: t('typeOther'),
  };
  const bucketLabels = {
    spendable: t('bucketSpendable'),
    reserve: t('bucketReserve'),
    locked: t('bucketLocked'),
  };
  const payoffLabels = {
    full_statement: t('modeFullStatement'),
    minimum: t('modeMinimum'),
    custom: t('modeCustom'),
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Liquid Accounts */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{t('liquidAccounts')}</h2>
          <span className="kpi-sub">{t('liquidAccountsSub')}</span>
        </div>

        <form onSubmit={saveAccount} className="form-grid" style={{ marginBottom: 16 }}>
          <div className="field">
            <label>{t('accountName')}</label>
            <input className="input" required placeholder={t('accountPlaceholder')} value={accForm.name} onChange={(e) => setAccForm({ ...accForm, name: e.target.value })} />
          </div>
          <div className="field">
            <label>{t('typeLabel')}</label>
            <select
              value={accForm.account_type}
              onChange={(e) => {
                const tVal = e.target.value;
                setAccForm({
                  ...accForm,
                  account_type: tVal,
                  bucket: tVal === 'deposit' ? 'locked' : accForm.bucket,
                });
              }}
            >
              <option value="checking">{t('typeChecking')}</option>
              <option value="savings">{t('typeSavings')}</option>
              <option value="deposit">{t('typeDeposit')}</option>
              <option value="yield_account">{t('typeYieldAccount')}</option>
              <option value="cash">{t('typeCash')}</option>
              <option value="other">{t('typeOther')}</option>
            </select>
          </div>
          <div className="field">
            <label>{t('bucketLabel')}</label>
            <select value={accForm.bucket} onChange={(e) => setAccForm({ ...accForm, bucket: e.target.value })}>
              <option value="spendable">{t('bucketSpendable')}</option>
              <option value="reserve">{t('bucketReserve')}</option>
              <option value="locked">{t('bucketLocked')}</option>
            </select>
          </div>
          <div className="field">
            <label>{t('balance')}</label>
            <input className="input" type="number" step="0.01" required placeholder="0.00" value={accForm.balance} onChange={(e) => setAccForm({ ...accForm, balance: e.target.value })} />
          </div>
          <div className="field">
            <label>{t('currency')}</label>
            <select value={accForm.currency} onChange={(e) => setAccForm({ ...accForm, currency: e.target.value })}>
              {curOptions.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          {(accForm.bucket === 'locked' || accForm.account_type === 'deposit') && (
            <div className="field">
              <label>{t('maturityDate')}</label>
              <DatePicker value={accForm.maturity_date} onChange={(v) => setAccForm({ ...accForm, maturity_date: v })} t={t} />
            </div>
          )}
          {(accForm.account_type === 'yield_account' || accForm.account_type === 'deposit' || accForm.daily_interest) && (
            <div className="field">
              <label>{t('dailyInterest')} ({accForm.currency}{t('perDayUnit')})</label>
              <input className="input" type="number" step="0.01" min="0" placeholder="0.00" value={accForm.daily_interest} onChange={(e) => setAccForm({ ...accForm, daily_interest: e.target.value })} />
            </div>
          )}
          <div className="field" style={{ display: 'flex', alignItems: 'flex-end', gap: 6 }}>
            <button type="submit" className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }}>
              {editingAccId !== null ? <><Check size={15} /> {t('save')}</> : <><Plus size={15} /> {t('addAccount')}</>}
            </button>
            {editingAccId !== null && (
              <button type="button" className="btn" onClick={cancelEditAccount} title={t('cancelEdit')}>
                <X size={15} />
              </button>
            )}
          </div>
        </form>

        <table>
          <thead>
            <tr>
              <th>{t('colName')}</th>
              <th>{t('colBucket')}</th>
              <th>{t('colBalance')}</th>
              <th>{t('colQuickUpdate')}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <td>
                  <strong>{a.name}</strong>
                  <div className="text-muted" style={{ fontSize: 11.5 }}>
                    {accountTypeLabels[a.account_type] || a.account_type.replace('_', ' ')}
                    {a.daily_interest > 0 ? ` · +${fmtMoney(a.daily_interest, a.currency)}${t('perDayUnit')}` : ''}
                    {a.maturity_date ? ` · ${t('matures')} ${a.maturity_date}` : ''}
                  </div>
                </td>
                <td>
                  <span className={`pill ${a.bucket === 'spendable' ? 'pill-spendable' : a.bucket === 'locked' ? 'pill-locked' : 'pill-reserve'}`}>
                    {bucketLabels[a.bucket] || a.bucket}
                  </span>
                </td>
                <td><strong>{fmtMoney(a.balance, a.currency)}</strong></td>
                <td>
                  <div style={{ display: 'flex', gap: 6, maxWidth: 200 }}>
                    <input
                      className="input"
                      type="number"
                      step="0.01"
                      placeholder={String(a.balance)}
                      value={quickBal[a.id] ?? ''}
                      onChange={(e) => setQuickBal({ ...quickBal, [a.id]: e.target.value })}
                    />
                    {quickBal[a.id] !== undefined && quickBal[a.id] !== '' && (
                      <button className="btn btn-emerald btn-sm" onClick={() => saveQuickBalance(a.id)}>
                        <Check size={14} />
                      </button>
                    )}
                  </div>
                </td>
                <td style={{ textAlign: 'right' }}>
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <button className="btn btn-sm" onClick={() => startEditAccount(a)} title={t('editAccount')}>
                      <Pencil size={14} />
                    </button>
                    <button className="btn btn-danger btn-sm" onClick={async () => { await api.deleteAccount(a.id); await onRefresh(); }} title={t('deleteAccount')}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {accounts.length === 0 && (
              <tr><td colSpan={5} className="text-muted">{t('noAccounts')}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Credit Cards */}
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{t('creditCards')}</h2>
          <span className="kpi-sub">{t('creditCardsSub')}</span>
        </div>

        <form onSubmit={saveCard} className="form-grid" style={{ marginBottom: 16 }}>
          <div className="field">
            <label>{t('cardName')}</label>
            <input className="input" required placeholder={t('cardPlaceholder')} value={cardForm.name} onChange={(e) => setCardForm({ ...cardForm, name: e.target.value })} />
          </div>
          <div className="field">
            <label>{t('currency')}</label>
            <select value={cardForm.currency} onChange={(e) => setCardForm({ ...cardForm, currency: e.target.value })}>
              {curOptions.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="field">
            <label>{t('statementBalance')}</label>
            <input className="input" type="number" step="0.01" min="0" required placeholder="0.00" value={cardForm.statement_balance} onChange={(e) => setCardForm({ ...cardForm, statement_balance: e.target.value })} />
          </div>
          <div className="field">
            <label>{t('totalCurrentBalance')}</label>
            <input className="input" type="number" step="0.01" min="0" required placeholder="0.00" value={cardForm.current_balance} onChange={(e) => setCardForm({ ...cardForm, current_balance: e.target.value })} />
          </div>
          <div className="field">
            <label>{t('creditLimit')}</label>
            <input className="input" type="number" step="0.01" min="0" placeholder="0.00" value={cardForm.credit_limit} onChange={(e) => setCardForm({ ...cardForm, credit_limit: e.target.value })} />
          </div>
          <div className="field">
            <label>{t('dueDay')}</label>
            <input className="input" type="number" min="1" max="31" placeholder={t('floating')} value={cardForm.due_day} onChange={(e) => setCardForm({ ...cardForm, due_day: e.target.value })} />
          </div>
          <div className="field">
            <label>{t('nextDueDate')}</label>
            <DatePicker value={cardForm.next_due_date} onChange={(v) => setCardForm({ ...cardForm, next_due_date: v })} t={t} />
          </div>
          <div className="field">
            <label>{t('cycleDays')}</label>
            <input className="input" type="number" min="1" max="365" required value={cardForm.cycle_days} onChange={(e) => setCardForm({ ...cardForm, cycle_days: e.target.value })} />
          </div>
          <div className="field">
            <label>{t('payoffMode')}</label>
            <select value={cardForm.payoff_mode} onChange={(e) => setCardForm({ ...cardForm, payoff_mode: e.target.value })}>
              <option value="full_statement">{t('modeFullStatement')}</option>
              <option value="minimum">{t('modeMinimum')}</option>
              <option value="custom">{t('modeCustom')}</option>
            </select>
          </div>
          {(cardForm.payoff_mode === 'minimum' || (cardForm.payoff_mode === 'full_statement' && cardForm.next_due_date)) && (
            <div className="field">
              <label>{cardForm.payoff_mode === 'minimum' ? t('minimumPayment') : t('monthlyMinimumGrace')}</label>
              <input className="input" type="number" step="0.01" min="0" value={cardForm.minimum_payment} onChange={(e) => setCardForm({ ...cardForm, minimum_payment: e.target.value })} />
            </div>
          )}
          {cardForm.payoff_mode === 'custom' && (
            <div className="field">
              <label>{t('customPayment')}</label>
              <input className="input" type="number" step="0.01" min="0" value={cardForm.custom_payment} onChange={(e) => setCardForm({ ...cardForm, custom_payment: e.target.value })} />
            </div>
          )}
          <div className="field" style={{ display: 'flex', alignItems: 'flex-end', gap: 6 }}>
            <button type="submit" className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }}>
              {editingCardId !== null ? <><Check size={15} /> {t('save')}</> : <><Plus size={15} /> {t('addCard')}</>}
            </button>
            {editingCardId !== null && (
              <button type="button" className="btn" onClick={cancelEditCard} title={t('cancelEdit')}>
                <X size={15} />
              </button>
            )}
          </div>
        </form>

        <table>
          <thead>
            <tr>
              <th>{t('colCard')}</th>
              <th>{t('colDueDay')}</th>
              <th>{t('colPayoffMode')}</th>
              <th>{t('colStmtCurrent')}</th>
              <th>{t('colActions')}</th>
            </tr>
          </thead>
          <tbody>
            {cards.map((c) => {
              const draft = quickCard[c.id] || {};
              return (
                <tr key={c.id}>
                  <td>
                    <strong>{c.name}</strong>
                    {c.last_paid_date && <div className="text-muted" style={{ fontSize: 11.5 }}>{t('paid')}: {c.last_paid_date}</div>}
                  </td>
                  <td>
                    {c.next_due_date ? (
                      <>
                        {c.next_due_date}
                        <div className="text-muted" style={{ fontSize: 11.5 }}>+{c.cycle_days || 30}{t('daysShort')}</div>
                      </>
                    ) : c.due_day != null ? (
                      <>{t('dayPrefix')} {c.due_day}</>
                    ) : (
                      <span className="text-muted">{t('floating')}</span>
                    )}
                  </td>
                  <td><span className="pill pill-cc">{payoffLabels[c.payoff_mode] || c.payoff_mode.replace('_', ' ')}</span></td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input
                        className="input"
                        style={{ width: 105 }}
                        type="number"
                        step="0.01"
                        title={t('statementBalance')}
                        placeholder={`${t('stmtShort')}: ${c.statement_balance}`}
                        value={draft.statement_balance ?? ''}
                        onChange={(e) => setQuickCard({ ...quickCard, [c.id]: { ...draft, statement_balance: e.target.value } })}
                      />
                      <input
                        className="input"
                        style={{ width: 105 }}
                        type="number"
                        step="0.01"
                        title={t('totalCurrentBalance')}
                        placeholder={`${t('currShort')}: ${c.current_balance}`}
                        value={draft.current_balance ?? ''}
                        onChange={(e) => setQuickCard({ ...quickCard, [c.id]: { ...draft, current_balance: e.target.value } })}
                      />
                      {(draft.statement_balance !== undefined || draft.current_balance !== undefined) && (
                        <button className="btn btn-emerald btn-sm" onClick={() => saveQuickCard(c.id, c)}>
                          <Check size={14} />
                        </button>
                      )}
                    </div>
                    <div className="text-muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                      {t('stmtShort')} {fmtMoney(c.statement_balance, c.currency)} · {t('totalShort')} {fmtMoney(c.current_balance, c.currency)}
                    </div>
                    {c.credit_limit > 0 && (() => {
                      const avail = Math.max(0, c.credit_limit - c.current_balance);
                      const util = Math.round((c.current_balance / c.credit_limit) * 100);
                      return (
                        <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                          {t('limitShort')} {fmtMoney(c.credit_limit, c.currency)} · {t('availShort')} {fmtMoney(avail, c.currency)} ·{' '}
                          <span style={{ color: util >= 80 ? 'var(--rose)' : util >= 30 ? 'var(--amber)' : 'var(--emerald)', fontWeight: 600 }}>
                            {t('utilShort')} {util}%
                          </span>
                        </div>
                      );
                    })()}
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                      <button className="btn btn-emerald btn-sm" onClick={async () => { await api.markCardPaid(c.id); await onRefresh(); }}>
                        {t('markPaid')}
                      </button>
                      <button className="btn btn-sm" onClick={() => startEditCard(c)} title={t('editCard')}>
                        <Pencil size={14} />
                      </button>
                      <button className="btn btn-danger btn-sm" onClick={async () => { await api.deleteCard(c.id); await onRefresh(); }} title={t('deleteCard')}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {cards.length === 0 && (
              <tr><td colSpan={5} className="text-muted">{t('noCards')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
