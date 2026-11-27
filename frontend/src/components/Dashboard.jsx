import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, ShieldAlert, TrendingUp } from 'lucide-react';
import { fmtMoney } from '../api';

function BalanceChart({
  series,
  baselineSeries,
  safetyBuffer,
  currency,
  showWeeks,
  showMonths,
  hoverIdx,
  selectedDate,
  onHoverChange,
  onSelectDate,
  windowStartIdx = 0,
  maxWindowStart = 0,
  onPanChange,
  t,
}) {
  const svgRef = useRef(null);
  const dragRef = useRef(null);
  const suppressClickRef = useRef(false);
  const wheelAccRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);

  const canPan = maxWindowStart > 0 && typeof onPanChange === 'function';
  const width = 820;
  const height = 240;
  const pad = { top: 24, right: 16, bottom: 30, left: 68 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || !canPan) return undefined;

    function handleWheel(e) {
      const isHorizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 0;
      const isShiftVertical = e.shiftKey && e.deltaY !== 0;
      if (!isHorizontal && !isShiftVertical) return;

      e.preventDefault();
      const deltaPx = isHorizontal ? e.deltaX : e.deltaY;
      const rect = svgEl.getBoundingClientRect();
      const plotWidthPx = Math.max(1, rect.width * (innerW / width));
      const pxPerDay = Math.max(4, plotWidthPx / Math.max(1, (series?.length || 2) - 1));

      wheelAccRef.current += deltaPx / pxPerDay;
      const step = wheelAccRef.current > 0 ? Math.floor(wheelAccRef.current) : Math.ceil(wheelAccRef.current);
      if (step !== 0) {
        wheelAccRef.current -= step;
        const nextIdx = Math.max(0, Math.min(maxWindowStart, windowStartIdx + step));
        if (nextIdx !== windowStartIdx) {
          onPanChange(nextIdx);
        }
      }
    }

    svgEl.addEventListener('wheel', handleWheel, { passive: false });
    return () => svgEl.removeEventListener('wheel', handleWheel);
  }, [canPan, innerW, maxWindowStart, onPanChange, series?.length, width, windowStartIdx]);

  if (!series || series.length === 0) return null;

  const values = series.map((d) => d.closing_balance);
  const baseValues = (baselineSeries || []).map((d) => d.closing_balance);
  const minVal = Math.min(0, safetyBuffer, ...values, ...baseValues);
  const maxVal = Math.max(safetyBuffer * 1.2, ...values, ...baseValues, 100);
  const midVal = (minVal + maxVal) / 2;
  const range = maxVal - minVal || 1;

  const xFor = (i) => pad.left + (i / Math.max(1, series.length - 1)) * innerW;
  const yFor = (v) => pad.top + innerH - ((v - minVal) / range) * innerH;

  const points = series.map((d, i) => `${xFor(i).toFixed(1)},${yFor(d.closing_balance).toFixed(1)}`).join(' ');
  const basePoints = baselineSeries && baselineSeries.length === series.length
    ? baselineSeries.map((d, i) => `${xFor(i).toFixed(1)},${yFor(d.closing_balance).toFixed(1)}`).join(' ')
    : null;
  const areaPoints = `${xFor(0).toFixed(1)},${(pad.top + innerH).toFixed(1)} ${points} ${xFor(series.length - 1).toFixed(1)},${(pad.top + innerH).toFixed(1)}`;
  const bufferY = yFor(safetyBuffer);
  const zeroY = yFor(0);
  const midY = yFor(midVal);
  const hovered = hoverIdx !== null ? series[hoverIdx] : null;
  const selectedIdx = selectedDate ? series.findIndex((d) => d.date === selectedDate) : -1;
  const active = hovered || (selectedIdx !== -1 ? series[selectedIdx] : null);
  const monthNames = t('months');

  const weekMarks = [];
  const monthMarks = [];
  let lastWeekLabelX = -999;

  series.forEach((d, i) => {
    const dt = new Date(`${d.date}T00:00:00`);
    const dayOfMonth = dt.getDate();
    const dayOfWeek = dt.getDay(); // 0=Sun, 1=Mon
    const x = xFor(i);
    const shortMon = monthNames[dt.getMonth()].slice(0, 3);

    if (dayOfMonth === 1) {
      monthMarks.push({ i, x, label: `${shortMon} 1` });
    }
    if (dayOfWeek === 1) {
      const showLabel = i > 0 && x - lastWeekLabelX >= 56 && x < width - pad.right - 36;
      if (showLabel) lastWeekLabelX = x;
      weekMarks.push({
        i,
        x,
        showLabel,
        label: `${dayOfMonth} ${shortMon}`,
      });
    }
  });

  const weekBounds = [pad.left];
  for (const w of weekMarks) {
    if (w.x > weekBounds[weekBounds.length - 1] + 0.5) {
      weekBounds.push(w.x);
    }
  }
  const rightEdge = width - pad.right;
  if (rightEdge > weekBounds[weekBounds.length - 1] + 0.5) {
    weekBounds.push(rightEdge);
  }
  const oddWeekSpans = [];
  for (let idx = 0; idx < weekBounds.length - 1; idx++) {
    if (idx % 2 === 1) {
      oddWeekSpans.push({ x1: weekBounds[idx], x2: weekBounds[idx + 1] });
    }
  }

  function handlePointerDown(e) {
    if (!canPan) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    suppressClickRef.current = false;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startIdx: windowStartIdx,
      moved: false,
    };
  }

  function handlePointerMove(e) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) > 4) {
      drag.moved = true;
      suppressClickRef.current = true;
      setIsDragging(true);
      onHoverChange(null);
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    if (!drag.moved) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const plotWidthPx = Math.max(1, rect.width * (innerW / width));
    const pxPerDay = Math.max(2, plotWidthPx / Math.max(1, series.length - 1));
    const deltaDays = Math.round(-dx / pxPerDay);
    const nextIdx = Math.max(0, Math.min(maxWindowStart, drag.startIdx + deltaDays));
    if (nextIdx !== windowStartIdx) {
      onPanChange(nextIdx);
    }
  }

  function handlePointerUp(e) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.moved) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
      requestAnimationFrame(() => {
        suppressClickRef.current = false;
      });
    }
    dragRef.current = null;
    setIsDragging(false);
  }

  return (
    <div style={{ position: 'relative' }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{
          width: '100%',
          height: 'auto',
          display: 'block',
          cursor: isDragging ? 'grabbing' : canPan ? 'grab' : undefined,
          touchAction: canPan ? 'pan-y' : undefined,
          userSelect: 'none',
        }}
      >
        <defs>
          <linearGradient id="balGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Odd-week shading */}
        {showWeeks && oddWeekSpans.map((sp, idx) => (
          <rect
            key={`wk-band-${idx}`}
            x={sp.x1}
            y={pad.top}
            width={sp.x2 - sp.x1}
            height={innerH}
            fill="rgba(148, 163, 184, 0.06)"
          />
        ))}

        {/* Horizontal midpoint guide */}
        <line
          x1={pad.left}
          x2={width - pad.right}
          y1={midY}
          y2={midY}
          stroke="rgba(148, 163, 184, 0.14)"
          strokeDasharray="2 4"
        />

        {/* Weekly vertical marks */}
        {showWeeks && weekMarks.map((w) => (
          <g key={`wk-${w.i}`}>
            <line
              x1={w.x}
              x2={w.x}
              y1={pad.top}
              y2={pad.top + innerH}
              stroke="rgba(148, 163, 184, 0.42)"
              strokeDasharray="2 3"
            />
            {w.showLabel && (
              <text x={w.x} y={height - 8} textAnchor="middle" fill="#64748b" fontSize="10">
                {w.label}
              </text>
            )}
          </g>
        ))}

        {/* Month boundary marks */}
        {showMonths && monthMarks.map((m) => (
          <g key={`mo-${m.i}`}>
            <line
              x1={m.x}
              x2={m.x}
              y1={pad.top - 4}
              y2={pad.top + innerH + 4}
              stroke="rgba(56, 189, 248, 0.42)"
              strokeDasharray="4 3"
            />
            <text
              x={Math.min(width - pad.right - 22, Math.max(pad.left + 4, m.x + 4))}
              y={14}
              fill="#38bdf8"
              fontSize="10.5"
              fontWeight="600"
            >
              {m.label}
            </text>
          </g>
        ))}

        {/* Zero line */}
        {minVal < 0 && (
          <line x1={pad.left} x2={width - pad.right} y1={zeroY} y2={zeroY} stroke="#f43f5e" strokeOpacity="0.45" strokeDasharray="3 3" />
        )}

        {/* Safety buffer line */}
        {safetyBuffer > 0 && (
          <>
            <line x1={pad.left} x2={width - pad.right} y1={bufferY} y2={bufferY} stroke="#f59e0b" strokeOpacity="0.65" strokeDasharray="5 4" />
            <text x={pad.left + 6} y={bufferY - 5} fill="#f59e0b" fontSize="10.5">
              {t('buffer')}: {fmtMoney(safetyBuffer, currency)}
            </text>
          </>
        )}

        {/* Area & Line */}
        <polygon points={areaPoints} fill="url(#balGrad)" />
        {basePoints && (
          <polyline fill="none" stroke="#94a3b8" strokeWidth="1.6" strokeDasharray="5 4" strokeOpacity="0.8" points={basePoints} />
        )}
        <polyline fill="none" stroke="#38bdf8" strokeWidth="2.2" points={points} />

        {/* Change / event dots */}
        {series.map((d, i) => {
          if (!d.events || d.events.length === 0) return null;
          const hasCcPay = d.events.some((e) => e.kind === 'cc_payment');
          const hasOnlyDailyInterest = d.events.every((e) => e.source_type === 'yield_account');
          if (hasOnlyDailyInterest) return null;
          const dotColor = d.net_change > 0 ? '#22c55e' : hasCcPay ? '#a855f7' : d.net_change < 0 ? '#f43f5e' : '#94a3b8';
          return (
            <circle
              key={`ev-${d.date}`}
              cx={xFor(i)}
              cy={yFor(d.closing_balance)}
              r="2.8"
              fill={dotColor}
              stroke="#0b0f17"
              strokeWidth="1"
            />
          );
        })}

        {/* Y axis labels */}
        <text x={pad.left - 8} y={pad.top + 4} textAnchor="end" fill="#8b9bb4" fontSize="10.5">
          {fmtMoney(maxVal, currency)}
        </text>
        <text x={pad.left - 8} y={midY + 3} textAnchor="end" fill="#64748b" fontSize="10">
          {fmtMoney(midVal, currency)}
        </text>
        <text x={pad.left - 8} y={pad.top + innerH} textAnchor="end" fill="#8b9bb4" fontSize="10.5">
          {fmtMoney(minVal, currency)}
        </text>

        {/* X axis start/end labels */}
        <text x={pad.left} y={height - 8} fill="#8b9bb4" fontSize="10.5">{series[0].date}</text>
        <text x={width - pad.right} y={height - 8} textAnchor="end" fill="#8b9bb4" fontSize="10.5">
          {series[series.length - 1].date}
        </text>

        {/* Selected point marker */}
        {selectedIdx !== -1 && (
          <>
            <line
              x1={xFor(selectedIdx)}
              x2={xFor(selectedIdx)}
              y1={pad.top}
              y2={pad.top + innerH}
              stroke="rgba(56, 189, 248, 0.55)"
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />
            <circle
              cx={xFor(selectedIdx)}
              cy={yFor(series[selectedIdx].closing_balance)}
              r="7"
              fill="none"
              stroke="#38bdf8"
              strokeWidth="1.8"
            />
          </>
        )}

        {/* Hover crosshair */}
        {hovered && (
          <line
            x1={xFor(hoverIdx)}
            x2={xFor(hoverIdx)}
            y1={pad.top}
            y2={pad.top + innerH}
            stroke="rgba(226, 232, 240, 0.35)"
            strokeWidth="1"
          />
        )}

        {/* Interactive columns */}
        {series.map((d, i) => {
          const cx = xFor(i);
          const colW = innerW / Math.max(1, series.length);
          return (
            <rect
              key={d.date}
              x={cx - colW / 2}
              y={pad.top}
              width={colW}
              height={innerH}
              fill="transparent"
              style={!isDragging && d.events && d.events.length > 0 ? { cursor: 'pointer' } : undefined}
              onClick={() => {
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                if (d.events && d.events.length > 0) {
                  onSelectDate(d.date);
                }
              }}
              onMouseEnter={() => {
                if (!isDragging) onHoverChange(i);
              }}
              onMouseLeave={() => {
                if (!isDragging) onHoverChange(null);
              }}
            />
          );
        })}

        {hovered && (
          <circle
            cx={xFor(hoverIdx)}
            cy={yFor(hovered.closing_balance)}
            r="4.8"
            fill={hovered.negative ? '#f43f5e' : hovered.below_buffer ? '#f59e0b' : '#38bdf8'}
            stroke="#0b0f17"
            strokeWidth="2"
          />
        )}
      </svg>

      <div
        style={{
          height: 28,
          marginTop: 6,
          fontSize: 12.5,
          color: 'var(--muted)',
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          overflow: 'hidden',
          whiteSpace: 'nowrap',
        }}
      >
        {active ? (
          <>
            <span style={{ flexShrink: 0 }}><strong style={{ color: 'var(--text)' }}>{active.date}</strong></span>
            <span style={{ flexShrink: 0 }}>{t('closing')}: <strong style={{ color: active.negative ? 'var(--rose)' : 'var(--text)' }}>{fmtMoney(active.closing_balance, currency)}</strong></span>
            {active.events.length > 0 && (
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {t('eventsLabel')}: {active.events.map((e) => (
                  e.kind === 'cc_charge'
                    ? `${e.title} (${fmtMoney(e.original_amount, e.currency)} → ${e.category})`
                    : `${e.title} (${e.amount_base >= 0 ? '+' : ''}${fmtMoney(e.amount_base, currency)})`
                )).join(', ')}
              </span>
            )}
          </>
        ) : (
          <span style={{ opacity: 0.6 }}>{series[0].date} → {series[series.length - 1].date}</span>
        )}
      </div>
    </div>
  );
}

export default function Dashboard({ projection, eventsSeries, compareData, horizonDays, onHorizonChange, t }) {
  const [showWeeks, setShowWeeks] = useState(true);
  const [showMonths, setShowMonths] = useState(true);
  const [hoverIdx, setHoverIdx] = useState(null);
  const [selectedDate, setSelectedDate] = useState(null);
  const [windowStartIdx, setWindowStartIdx] = useState(0);
  const [eventsLimit, setEventsLimit] = useState(null);
  const graphCardRef = useRef(null);
  const tableWrapRef = useRef(null);
  const rowRefs = useRef({});
  const scrollTableRef = useRef(false);

  const series = projection?.daily_series || [];
  const tableSeries = eventsSeries || series;
  const maxWindowStart = eventsSeries && eventsSeries.length > 0
    ? Math.max(0, eventsSeries.length - 1 - horizonDays)
    : 0;
  const effectiveStartIdx = Math.min(windowStartIdx, maxWindowStart);
  const panStep = Math.max(7, Math.floor(horizonDays / 2));
  const chartSeries = eventsSeries && eventsSeries.length > 0
    ? eventsSeries.slice(effectiveStartIdx, effectiveStartIdx + horizonDays + 1)
    : series;
  const hoveredDate = hoverIdx !== null && chartSeries[hoverIdx] ? chartSeries[hoverIdx].date : null;

  const allUpcomingEvents = tableSeries
    .flatMap((d) => d.events.map((ev) => ({ ...ev, date: d.date, closing_balance: d.closing_balance })));
  const upcomingEvents = eventsLimit ? allUpcomingEvents.slice(0, eventsLimit) : allUpcomingEvents;

  function handleGraphSelectDate(date) {
    scrollTableRef.current = true;
    setSelectedDate(date);
  }

  function handleTableRowClick(date) {
    scrollTableRef.current = false;
    setSelectedDate(date);
    setHoverIdx(null);
    const targetIdx = tableSeries.findIndex((d) => d.date === date);
    if (targetIdx !== -1 && (targetIdx < windowStartIdx || targetIdx > windowStartIdx + horizonDays)) {
      const maxStart = Math.max(0, tableSeries.length - 1 - horizonDays);
      const nextStart = Math.max(0, Math.min(maxStart, targetIdx - Math.floor(horizonDays / 2)));
      setWindowStartIdx(nextStart);
    }
    graphCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  useEffect(() => {
    if (!selectedDate || !scrollTableRef.current || !tableWrapRef.current) return;
    scrollTableRef.current = false;
    const matchIdx = upcomingEvents.findIndex((ev) => ev.date >= selectedDate);
    if (matchIdx === -1) return;
    const rowEl = rowRefs.current[matchIdx];
    if (!rowEl) return;
    tableWrapRef.current.scrollTo({
      top: Math.max(0, rowEl.offsetTop - 40),
      behavior: 'smooth',
    });
  }, [selectedDate]);

  useEffect(() => {
    const horizons = [30, 60, 90, 180, 365];

    function onVim(e) {
      const { key, count = 1 } = e.detail || {};
      if (key === 'w') {
        setShowWeeks((v) => !v);
      } else if (key === 'm') {
        setShowMonths((v) => !v);
      } else if (key === 't') {
        setWindowStartIdx(0);
        setSelectedDate(null);
      } else if (key === '[' || key === ']') {
        const curIdx = horizons.indexOf(horizonDays);
        if (curIdx !== -1) {
          const nextIdx = key === '['
            ? Math.max(0, curIdx - count)
            : Math.min(horizons.length - 1, curIdx + count);
          if (nextIdx !== curIdx) {
            setWindowStartIdx(0);
            onHorizonChange(horizons[nextIdx]);
          }
        }
      } else if (key === 'H' || key === 'L') {
        if (maxWindowStart > 0) {
          const delta = (key === 'L' ? 1 : -1) * panStep * count;
          setWindowStartIdx((prev) => Math.max(0, Math.min(maxWindowStart, prev + delta)));
        }
      } else if (key === 'h' || key === 'l') {
        if (!tableSeries.length) return;
        const step = (key === 'l' ? 1 : -1) * count;
        const curIdx = selectedDate ? tableSeries.findIndex((d) => d.date === selectedDate) : -1;
        const baseIdx = curIdx === -1 ? effectiveStartIdx : curIdx;
        const nextIdx = Math.max(0, Math.min(tableSeries.length - 1, baseIdx + step));
        const nextDate = tableSeries[nextIdx].date;
        scrollTableRef.current = true;
        setSelectedDate(nextDate);
        if (nextIdx < effectiveStartIdx) {
          setWindowStartIdx(nextIdx);
        } else if (nextIdx > effectiveStartIdx + horizonDays) {
          setWindowStartIdx(Math.min(maxWindowStart, nextIdx - horizonDays));
        }
      }
    }

    window.addEventListener('runway-vim', onVim);
    return () => window.removeEventListener('runway-vim', onVim);
  }, [effectiveStartIdx, horizonDays, maxWindowStart, onHorizonChange, panStep, selectedDate, tableSeries]);

  if (!projection) return null;
  const { summary: s, base_currency: cur, warnings } = projection;

  return (
    <>
      {warnings.map((w, idx) => (
        <div key={idx} className={`alert ${w.level === 'critical' || w.level === 'error' ? 'alert-critical' : 'alert-warning'}`}>
          {w.level === 'critical' || w.level === 'error' ? <ShieldAlert size={18} /> : <AlertTriangle size={18} />}
          <span>{w.message}</span>
        </div>
      ))}

      <div className="grid-4">
        <div className="card">
          <div className="kpi-label">{t('dailySafeToSpend')}</div>
          <div className={`kpi-value ${s.daily_safe_to_spend > 0 ? 'text-emerald' : 'text-rose'}`}>
            {fmtMoney(s.daily_safe_to_spend, cur)}
            <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}> {t('perDay')}</span>
          </div>
          <div className="kpi-sub">
            {t('pool')}: {fmtMoney(s.discretionary_pool, cur)} · {s.next_income_date ? `${t('nextIncome')} ${s.next_income_date}` : t('next30d')}
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">{t('netLiquidCash')}</div>
          <div className={`kpi-value ${s.net_liquid_cash >= 0 ? 'text-accent' : 'text-rose'}`}>
            {fmtMoney(s.net_liquid_cash, cur)}
          </div>
          <div className="kpi-sub">
            {t('liquid')} {fmtMoney(s.total_liquid, cur)} − {t('cc')} {fmtMoney(s.total_cc_debt, cur)}
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">{t('spendableVsReserve')}</div>
          <div className="kpi-value">{fmtMoney(s.spendable_cash, cur)}</div>
          <div className="kpi-sub">
            {t('reserve')}: {fmtMoney(s.reserve_cash, cur)}{s.locked_cash > 0 ? ` · ${t('locked')}: ${fmtMoney(s.locked_cash, cur)}` : ''} · {t('buffer')}: {fmtMoney(projection.safety_buffer, cur)}
          </div>
        </div>

        <div className="card">
          <div className="kpi-label">{t('monthlyFreeCashflow')}</div>
          <div className={`kpi-value ${s.monthly_free_cashflow >= 0 ? 'text-emerald' : 'text-rose'}`}>
            {fmtMoney(s.monthly_free_cashflow, cur)}
          </div>
          <div className="kpi-sub">
            +{fmtMoney(s.monthly_income, cur)} {t('inShort')} / −{fmtMoney(s.monthly_expenses, cur)} {t('outShort')}
          </div>
        </div>
      </div>

      <div className="card" ref={graphCardRef}>
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <TrendingUp size={17} className="text-accent" />
            <h2 className="card-title">{t('projectedSpendable')} ({horizonDays}d)</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {effectiveStartIdx > 0 && (
              <div className="horizon-pills">
                <button
                  type="button"
                  className="horizon-pill active"
                  onClick={() => {
                    setWindowStartIdx(0);
                    setSelectedDate(null);
                  }}
                >
                  {t('todayBtn')}
                </button>
              </div>
            )}
            {maxWindowStart > 0 && (
              <div className="horizon-pills">
                <button
                  type="button"
                  className="horizon-pill"
                  disabled={effectiveStartIdx <= 0}
                  style={{ display: 'inline-flex', alignItems: 'center', ...(effectiveStartIdx <= 0 ? { opacity: 0.4, cursor: 'default' } : {}) }}
                  onClick={() => setWindowStartIdx(Math.max(0, effectiveStartIdx - panStep))}
                  aria-label="Pan backward"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="horizon-pill"
                  disabled={effectiveStartIdx >= maxWindowStart}
                  style={{ display: 'inline-flex', alignItems: 'center', ...(effectiveStartIdx >= maxWindowStart ? { opacity: 0.4, cursor: 'default' } : {}) }}
                  onClick={() => setWindowStartIdx(Math.min(maxWindowStart, effectiveStartIdx + panStep))}
                  aria-label="Pan forward"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
            <div className="horizon-pills">
              <button
                type="button"
                className={`horizon-pill ${showWeeks ? 'active' : ''}`}
                onClick={() => setShowWeeks((v) => !v)}
              >
                {t('weeksToggle')}
              </button>
              <button
                type="button"
                className={`horizon-pill ${showMonths ? 'active' : ''}`}
                onClick={() => setShowMonths((v) => !v)}
              >
                {t('monthsToggle')}
              </button>
            </div>
            <div className="horizon-pills">
              {[30, 60, 90, 180, 365].map((d) => (
                <button
                  key={d}
                  className={`horizon-pill ${horizonDays === d ? 'active' : ''}`}
                  onClick={() => {
                    setWindowStartIdx(0);
                    onHorizonChange(d);
                  }}
                >
                  {d}d
                </button>
              ))}
            </div>
          </div>
        </div>
        <BalanceChart
          series={chartSeries}
          baselineSeries={compareData?.base?.daily_series?.slice(effectiveStartIdx, effectiveStartIdx + horizonDays + 1)}
          safetyBuffer={projection.safety_buffer}
          currency={cur}
          showWeeks={showWeeks}
          showMonths={showMonths}
          hoverIdx={hoverIdx}
          selectedDate={selectedDate}
          onHoverChange={setHoverIdx}
          onSelectDate={handleGraphSelectDate}
          windowStartIdx={effectiveStartIdx}
          maxWindowStart={maxWindowStart}
          onPanChange={setWindowStartIdx}
          t={t}
        />
        <div className="kpi-sub" style={{ marginTop: 10 }}>
          {t('tightest30d')}: <strong>{s.bottleneck_date}</strong> ({fmtMoney(s.bottleneck_balance, cur)}) ·{' '}
          {t('horizonLow')}: <strong>{s.horizon_trough_date}</strong> ({fmtMoney(s.horizon_trough_balance, cur)})
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">{t('upcomingEvents')} ({upcomingEvents.length})</h2>
            <span className="kpi-sub">{t('upcomingSub')}</span>
          </div>
          <div className="horizon-pills">
            {[10, 25, 50, 100, null].map((limit) => (
              <button
                key={limit ?? 'all'}
                type="button"
                className={`horizon-pill ${eventsLimit === limit ? 'active' : ''}`}
                onClick={() => setEventsLimit(limit)}
              >
                {limit ?? t('allEvents')}
              </button>
            ))}
          </div>
        </div>
        {upcomingEvents.length === 0 ? (
          <p className="text-muted" style={{ margin: 0, fontSize: 13.5 }}>
            {t('noUpcomingEvents')}
          </p>
        ) : (
          <div ref={tableWrapRef} style={{ maxHeight: 340, overflowY: 'auto', position: 'relative' }}>
            <table>
              <thead style={{ position: 'sticky', top: 0, background: 'var(--surface)', zIndex: 1 }}>
                <tr>
                  <th>{t('colDate')}</th>
                  <th>{t('colEvent')}</th>
                  <th>{t('colType')}</th>
                  <th>{t('colAmount')}</th>
                  <th>{t('colProjectedBalance')}</th>
                </tr>
              </thead>
              <tbody>
                {upcomingEvents.map((ev, idx) => {
                  const isHighlighted = selectedDate === ev.date || hoveredDate === ev.date;
                  return (
                    <tr
                      key={`${ev.date}-${ev.title}-${idx}`}
                      ref={(el) => { rowRefs.current[idx] = el; }}
                      onClick={() => handleTableRowClick(ev.date)}
                      style={{
                        cursor: 'pointer',
                        ...(isHighlighted ? { background: 'rgba(56, 189, 248, 0.14)' } : {}),
                      }}
                    >
                      <td>{ev.date}</td>
                      <td>{ev.title}</td>
                      <td>
                        <span className={`pill ${ev.kind === 'income' ? 'pill-income' : ev.kind === 'cc_payment' || ev.kind === 'cc_charge' ? 'pill-cc' : 'pill-expense'}`}>
                          {ev.kind === 'cc_payment'
                            ? t('ccDue')
                            : ev.kind === 'cc_charge'
                              ? ev.category
                              : ev.kind === 'income'
                                ? t('kindIncome')
                                : t('kindExpense')}
                        </span>
                      </td>
                      <td className={ev.kind === 'cc_charge' ? 'text-muted' : ev.amount_base >= 0 ? 'text-emerald' : 'text-rose'}>
                        {ev.kind === 'cc_charge'
                          ? fmtMoney(ev.original_amount, ev.currency)
                          : `${ev.amount_base >= 0 ? '+' : ''}${fmtMoney(ev.amount_base, cur)}`}
                        {ev.kind !== 'cc_charge' && ev.currency !== cur && (
                          <span className="text-muted" style={{ fontSize: 11.5 }}> ({ev.original_amount} {ev.currency})</span>
                        )}
                      </td>
                      <td>{fmtMoney(ev.closing_balance, cur)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
