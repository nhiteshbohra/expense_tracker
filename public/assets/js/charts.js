'use strict';

import { state, formatINR } from './state.js';

let categoryChartInstance = null;
let trendChartInstance = null;
let netWorthChartInstance = null;

const CHART_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

const CAT_COLORS = {
  Food: '#f59e0b',
  College: '#6366f1',
  Personal: '#ec4899',
  Transportation: '#14b8a6',
  Rent: '#f43f5e',
  Bills: '#3b82f6',
  Intership: '#059669',
  Internship: '#059669',
  Miscellaneous: '#64748b',
  Work: '#10b981',
  Return: '#0284c7',
  Gift: '#f97316',
  Other: '#94a3b8'
};

function setChartEmpty(canvas, message) {
  const box = canvas?.parentElement;
  if (!box) return;
  let emptyEl = box.querySelector('.chart-empty');
  if (message) {
    canvas.style.display = 'none';
    if (!emptyEl) {
      emptyEl = document.createElement('div');
      emptyEl.className = 'chart-empty';
      box.appendChild(emptyEl);
    }
    emptyEl.textContent = message;
  } else {
    canvas.style.display = 'block';
    if (emptyEl) emptyEl.remove();
  }
}

function formatAxisTick(value) {
  const n = Number(value || 0);
  if (Math.abs(n) >= 100000) return `${(n / 100000).toFixed(1)}L`;
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function renderCharts() {
  if (!state.summary || typeof window.Chart === 'undefined') return;

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const tickColor = isDark ? '#a8b6c8' : '#475569';
  const gridColor = isDark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.08)';
  const incomeColor = isDark ? '#34d399' : '#047857';
  const expenseColor = isDark ? '#fb7185' : '#dc2626';
  const nwColor = isDark ? '#60a5fa' : '#2563eb';
  const nwFill = isDark ? 'rgba(96,165,250,0.18)' : 'rgba(37,99,235,0.12)';
  const isNarrow = window.innerWidth <= 640;

  const catCtx = document.getElementById('categoryChart');
  if (catCtx && catCtx.offsetParent !== null) {
    const allCats = (state.summary.byCategory || []).filter((c) => Number(c.total || 0) > 0);
    if (categoryChartInstance) {
      categoryChartInstance.destroy();
      categoryChartInstance = null;
    }
    if (allCats.length === 0) {
      setChartEmpty(catCtx, 'No expenses recorded for this period.');
    } else {
      setChartEmpty(catCtx, null);
      const topCats = allCats.slice(0, 6);
      const overflowTotal = allCats.slice(6).reduce((sum, c) => sum + Number(c.total || 0), 0);
      const chartCats = overflowTotal > 0 ? [...topCats, { category: 'Other', total: overflowTotal }] : topCats;
      const labels = chartCats.map((c) => c.category);
      const data = chartCats.map((c) => Number(c.total || 0));
      const grandTotal = data.reduce((s, v) => s + v, 0) || 1;
      const fallbackColors = ['#059669', '#0284c7', '#f59e0b', '#6366f1', '#ec4899', '#14b8a6', '#94a3b8'];
      const colors = chartCats.map((c, idx) => CAT_COLORS[c.category] || fallbackColors[idx % fallbackColors.length]);

      categoryChartInstance = new window.Chart(catCtx, {
        type: 'doughnut',
        data: {
          labels,
          datasets: [{ data, backgroundColor: colors, borderWidth: 0 }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '66%',
          plugins: {
            legend: {
              position: isNarrow ? 'bottom' : 'right',
              labels: { color: tickColor, boxWidth: 10, padding: 12, font: { family: CHART_FONT, size: 12 } }
            },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const val = Number(ctx.parsed || 0);
                  const pct = Math.round((val / grandTotal) * 1000) / 10;
                  return ` ${ctx.label}: ${formatINR(val)} (${pct}%)`;
                }
              }
            }
          }
        }
      });
    }
  }

  const trendCtx = document.getElementById('trendChart');
  if (trendCtx && trendCtx.offsetParent !== null) {
    const trend = state.summary.monthlyTrend || [];
    if (trendChartInstance) {
      trendChartInstance.destroy();
      trendChartInstance = null;
    }
    if (trend.length === 0) {
      setChartEmpty(trendCtx, 'No monthly cashflow data yet.');
    } else {
      setChartEmpty(trendCtx, null);
      const months = trend.map((m) => m.month);
      const incomeData = trend.map((m) => Number(m.income || 0));
      const expenseData = trend.map((m) => Number(m.expense || 0));

      trendChartInstance = new window.Chart(trendCtx, {
        type: 'bar',
        data: {
          labels: months,
          datasets: [
            { label: 'Income', data: incomeData, backgroundColor: incomeColor, borderRadius: 4 },
            { label: 'Expense', data: expenseData, backgroundColor: expenseColor, borderRadius: 4 }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            x: { grid: { display: false }, ticks: { color: tickColor, font: { family: CHART_FONT, size: 11 } } },
            y: {
              grid: { color: gridColor },
              ticks: {
                color: tickColor,
                font: { family: CHART_FONT, size: 11 },
                callback: (val) => formatAxisTick(val)
              }
            }
          },
          plugins: {
            legend: { labels: { color: tickColor, boxWidth: 10, font: { family: CHART_FONT, size: 12 } } },
            tooltip: {
              callbacks: {
                label: (ctx) => ` ${ctx.dataset.label}: ${formatINR(ctx.parsed.y)}`
              }
            }
          }
        }
      });
    }
  }

  const nwCtx = document.getElementById('netWorthChart');
  if (nwCtx && nwCtx.offsetParent !== null) {
    const nwTrend = (state.summary.insights && state.summary.insights.netWorthTrend) || [];
    if (netWorthChartInstance) {
      netWorthChartInstance.destroy();
      netWorthChartInstance = null;
    }
    if (nwTrend.length === 0) {
      setChartEmpty(nwCtx, 'Not enough history for net worth trajectory.');
    } else {
      setChartEmpty(nwCtx, null);
      const months = nwTrend.map((m) => m.month);
      const values = nwTrend.map((m) => Number(m.netWorth || 0));

      netWorthChartInstance = new window.Chart(nwCtx, {
        type: 'line',
        data: {
          labels: months,
          datasets: [
            {
              label: 'Net Worth',
              data: values,
              borderColor: nwColor,
              backgroundColor: nwFill,
              fill: true,
              tension: 0.35,
              pointRadius: 3.5,
              borderWidth: 2.5
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            x: { grid: { display: false }, ticks: { color: tickColor, font: { family: CHART_FONT, size: 11 } } },
            y: {
              grid: { color: gridColor },
              ticks: {
                color: tickColor,
                font: { family: CHART_FONT, size: 11 },
                callback: (val) => formatAxisTick(val)
              }
            }
          },
          plugins: {
            legend: { labels: { color: tickColor, boxWidth: 10, font: { family: CHART_FONT, size: 12 } } },
            tooltip: {
              callbacks: {
                label: (ctx) => ` Net Worth: ${formatINR(ctx.parsed.y)}`
              }
            }
          }
        }
      });
    }
  }
}
