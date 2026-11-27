import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { fmtMoney } from '../api';
import { getLocale } from '../i18n';

export default function CalendarView({ projection, lang, t }) {
  const [monthOffset, setMonthOffset] = useState(0);
  const [selectedDate, setSelectedDate] = useState(projection?.as_of || null);

  useEffect(() => {
    if (!projection?.as_of) return undefined;
    function onVim(e) {
      const { key, count = 1 } = e.detail || {};
      const baseDate = new Date(`${projection.as_of}T00:00:00`);

      function moveDays(delta) {
        setSelectedDate((prev) => {
          const curIso = prev || projection.as_of;
          const dt = new Date(`${curIso}T00:00:00`);
          dt.setDate(dt.getDate() + delta);
          const nextIso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
          const nextOffset = (dt.getFullYear() - baseDate.getFullYear()) * 12 + (dt.getMonth() - baseDate.getMonth());
          setMonthOffset(nextOffset);
          return nextIso;
        });
      }

      if (key === 'h') moveDays(-1 * count);
      else if (key === 'l') moveDays(1 * count);
      else if (key === 'j') moveDays(7 * count);
      else if (key === 'k') moveDays(-7 * count);
      else if (key === 'H' || key === '[') setMonthOffset((m) => m - count);
      else if (key === 'L' || key === ']') setMonthOffset((m) => m + count);
      else if (key === 't') {
        setMonthOffset(0);
        setSelectedDate(projection.as_of);
      }
    }

    window.addEventListener('runway-vim', onVim);
    return () => window.removeEventListener('runway-vim', onVim);
  }, [projection?.as_of]);

  const dayMap = useMemo(() => {
    const map = {};
    if (projection?.daily_series) {
      for (const d of projection.daily_series) {
        map[d.date] = d;
      }
    }
    return map;
  }, [projection]);

  if (!projection) return null;
  const cur = projection.base_currency;

  const baseDate = new Date(`${projection.as_of}T00:00:00`);
  const viewDate = new Date(baseDate.getFullYear(), baseDate.getMonth() + monthOffset, 1);
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleDateString(getLocale(lang), { month: 'long', year: 'numeric' });
  const weekdays = t('weekdays');

  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7; // Mon=0
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells = [];
  for (let i = 0; i < firstWeekday; i++) {
    cells.push({ empty: true, key: `pre-${i}` });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push({ empty: false, day, iso, data: dayMap[iso] || null });
  }

  const selectedDay = selectedDate ? dayMap[selectedDate] : null;

  return (
    <div className="grid-2" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)' }}>
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">{monthLabel}</h2>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-sm" onClick={() => setMonthOffset((m) => m - 1)}>
              <ChevronLeft size={15} />
            </button>
            <button className="btn btn-sm" onClick={() => setMonthOffset(0)}>{t('today')}</button>
            <button className="btn btn-sm" onClick={() => setMonthOffset((m) => m + 1)}>
              <ChevronRight size={15} />
            </button>
          </div>
        </div>

        <div className="calendar-grid">
          {weekdays.map((w) => (
            <div key={w} className="cal-weekday">{w}</div>
          ))}
          {cells.map((c) => {
            if (c.empty) {
              return <div key={c.key} className="cal-cell outside" />;
            }
            const d = c.data;
            const classes = [
              'cal-cell',
              selectedDate === c.iso ? 'selected' : '',
              d?.negative ? 'negative' : d?.below_buffer ? 'below-buffer' : '',
            ].join(' ');

            return (
              <div key={c.iso} className={classes} onClick={() => setSelectedDate(c.iso)}>
                <div className="cal-day-head">
                  <strong>{c.day}</strong>
                  {d && (
                    <span style={{ fontSize: 10.5, color: d.negative ? 'var(--rose)' : d.below_buffer ? 'var(--amber)' : 'var(--muted)' }}>
                      {fmtMoney(d.closing_balance, cur)}
                    </span>
                  )}
                </div>
                {d?.events.slice(0, 3).map((ev, idx) => (
                  <div
                    key={idx}
                    className={`cal-ev ${ev.kind === 'income' ? 'pill-income' : ev.kind === 'cc_payment' || ev.kind === 'cc_charge' ? 'pill-cc' : 'pill-expense'}`}
                    title={ev.kind === 'cc_charge' ? `${ev.title}: ${fmtMoney(ev.original_amount, ev.currency)} (${ev.category})` : `${ev.title}: ${fmtMoney(ev.amount_base, cur)}`}
                  >
                    {ev.title}
                  </div>
                ))}
                {d && d.events.length > 3 && (
                  <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>+{d.events.length - 3} {t('more')}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="card" style={{ alignSelf: 'start' }}>
        <div className="card-header">
          <h2 className="card-title">{selectedDate || t('selectDay')}</h2>
        </div>
        {!selectedDay ? (
          <p className="text-muted" style={{ fontSize: 13.5, margin: 0 }}>
            {t('calendarHint', { days: projection.horizon_days })}
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}>
              <span className="text-muted">{t('opening')}</span>
              <span>{fmtMoney(selectedDay.opening_balance, cur)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13.5 }}>
              <span className="text-muted">{t('netChange')}</span>
              <span className={selectedDay.net_change >= 0 ? 'text-emerald' : 'text-rose'}>
                {selectedDay.net_change >= 0 ? '+' : ''}{fmtMoney(selectedDay.net_change, cur)}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 15, fontWeight: 700, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
              <span>{t('closingBalance')}</span>
              <span className={selectedDay.negative ? 'text-rose' : selectedDay.below_buffer ? 'text-amber' : 'text-emerald'}>
                {fmtMoney(selectedDay.closing_balance, cur)}
              </span>
            </div>

            <div style={{ marginTop: 8 }}>
              <div className="kpi-label" style={{ marginBottom: 8 }}>{t('eventsOn')} {selectedDay.date}</div>
              {selectedDay.events.length === 0 ? (
                <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>{t('noEventsDay')}</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {selectedDay.events.map((ev, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, background: 'var(--bg)', padding: '8px 10px', borderRadius: 8 }}>
                      <div>
                        <div>{ev.title}</div>
                        <div className="text-muted" style={{ fontSize: 11 }}>
                          {ev.kind === 'cc_payment'
                            ? t('creditCardDue')
                            : ev.kind === 'cc_charge'
                              ? `${t('chargedToCard')}: ${ev.category}`
                              : ev.category || ev.kind}
                        </div>
                      </div>
                      {ev.kind === 'cc_charge' ? (
                        <strong className="text-muted">
                          {fmtMoney(ev.original_amount, ev.currency)}
                        </strong>
                      ) : (
                        <strong className={ev.amount_base >= 0 ? 'text-emerald' : 'text-rose'}>
                          {ev.amount_base >= 0 ? '+' : ''}{fmtMoney(ev.amount_base, cur)}
                        </strong>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
