import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toIso(year, monthIdx, day) {
  return `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`;
}

function parseIso(str) {
  if (!str || typeof str !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (!m) return null;
  return { year: Number(m[1]), monthIdx: Number(m[2]) - 1, day: Number(m[3]) };
}

export default function DatePicker({ value, onChange, t, required = false, placeholder }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  const now = new Date();
  const todayIso = toIso(now.getFullYear(), now.getMonth(), now.getDate());
  const parsed = parseIso(value);

  const [viewYear, setViewYear] = useState(parsed?.year ?? now.getFullYear());
  const [viewMonth, setViewMonth] = useState(parsed?.monthIdx ?? now.getMonth());

  useEffect(() => {
    if (open) {
      const p = parseIso(value);
      setViewYear(p?.year ?? now.getFullYear());
      setViewMonth(p?.monthIdx ?? now.getMonth());
    }
  }, [open, value]);

  useEffect(() => {
    if (!open) return undefined;
    function onDocMouseDown(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    function onKeyDown(e) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const cells = useMemo(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const mondayIdx = (first.getDay() + 6) % 7; // 0 = Mon .. 6 = Sun
    const grid = [];
    for (let i = 0; i < mondayIdx; i += 1) grid.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) {
      grid.push(toIso(viewYear, viewMonth, d));
    }
    return grid;
  }, [viewYear, viewMonth]);

  function prevMonth() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  const months = t('months');
  const weekdays = t('weekdays');
  const monthLabel = Array.isArray(months) ? `${months[viewMonth]} ${viewYear}` : `${viewYear}-${pad2(viewMonth + 1)}`;

  return (
    <div className="dp-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`input dp-trigger ${!value ? 'dp-placeholder' : ''}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Calendar size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
          <span>{value || placeholder || t('selectDate')}</span>
        </span>
        {!required && value && (
          <span
            role="button"
            tabIndex={0}
            className="dp-clear"
            title={t('clear')}
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
              setOpen(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onChange('');
                setOpen(false);
              }
            }}
          >
            <X size={13} />
          </span>
        )}
      </button>

      {open && (
        <div className="dp-popover">
          <div className="dp-header">
            <button type="button" className="btn btn-sm" onClick={prevMonth} aria-label="Previous month">
              <ChevronLeft size={14} />
            </button>
            <strong>{monthLabel}</strong>
            <button type="button" className="btn btn-sm" onClick={nextMonth} aria-label="Next month">
              <ChevronRight size={14} />
            </button>
          </div>

          <div className="dp-weekdays">
            {weekdays.map((w) => (
              <div key={w} className="dp-weekday">{w}</div>
            ))}
          </div>

          <div className="dp-grid">
            {cells.map((iso, idx) => {
              if (!iso) return <div key={`empty-${idx}`} />;
              const dayNum = Number(iso.slice(8, 10));
              const isSelected = iso === value;
              const isToday = iso === todayIso;
              return (
                <button
                  key={iso}
                  type="button"
                  className={`dp-day ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}`}
                  onClick={() => {
                    onChange(iso);
                    setOpen(false);
                  }}
                >
                  {dayNum}
                </button>
              );
            })}
          </div>

          <div className="dp-footer">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                onChange(todayIso);
                setOpen(false);
              }}
            >
              {t('today')}
            </button>
            {!required && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
              >
                {t('clear')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
