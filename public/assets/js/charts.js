'use strict';

import { state } from './state.js';

let categoryChartInstance = null;
let trendChartInstance = null;
let netWorthChartInstance = null;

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

export function renderCharts() {
  if (!state.summary || typeof window.Chart === 'undefined') return;

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const tickColor = isDark ? '#a1a1aa' : '#64748b';
  const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';

  const catCtx = document.getElementById('categoryChart');
  if (catCtx) {
    const allCats = state.summary.byCategory || [];
    const topCats = allCats.slice(0, 6);
    const overflowTotal = allCats.slice(6).reduce((sum, c) => sum + Number(c.total || 0), 0);
    const chartCats = overflowTotal > 0 ? [...topCats, { category: 'Other', total: overflowTotal }] : topCats;
    const labels = chartCats.map((c) => c.category);
    const data = chartCats.map((c) => c.total);
    const fallbackColors = ['#059669', '#0284c7', '#f59e0b', '#6366f1', '#ec4899', '#14b8a6', '#94a3b8'];
    const colors = chartCats.map((c, idx) => CAT_COLORS[c.category] || fallbackColors[idx % fallbackColors.length]);

    if (categoryChartInstance) categoryChartInstance.destroy();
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
            position: 'right',
            labels: { color: tickColor, boxWidth: 10, padding: 12, font: { family: 'Plus Jakarta Sans', size: 12 } }
          }
        }
      }
    });
  }

  const trendCtx = document.getElementById('trendChart');
  if (trendCtx) {
    const trend = state.summary.monthlyTrend || [];
    const months = trend.map((m) => m.month);
    const incomeData = trend.map((m) => m.income);
    const expenseData = trend.map((m) => m.expense);

    if (trendChartInstance) trendChartInstance.destroy();
    trendChartInstance = new window.Chart(trendCtx, {
      type: 'bar',
      data: {
        labels: months,
        datasets: [
          { label: 'Income', data: incomeData, backgroundColor: '#059669', borderRadius: 4 },
          { label: 'Expense', data: expenseData, backgroundColor: '#e11d48', borderRadius: 4 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { grid: { display: false }, ticks: { color: tickColor } },
          y: { grid: { color: gridColor }, ticks: { color: tickColor } }
        },
        plugins: {
          legend: { labels: { color: tickColor, boxWidth: 10, font: { family: 'Plus Jakarta Sans', size: 12 } } }
        }
      }
    });
  }

  const nwCtx = document.getElementById('netWorthChart');
  if (nwCtx) {
    const nwTrend = (state.summary.insights && state.summary.insights.netWorthTrend) || [];
    const months = nwTrend.map((m) => m.month);
    const values = nwTrend.map((m) => m.netWorth);

    if (netWorthChartInstance) netWorthChartInstance.destroy();
    netWorthChartInstance = new window.Chart(nwCtx, {
      type: 'line',
      data: {
        labels: months,
        datasets: [
          {
            label: 'Net Worth',
            data: values,
            borderColor: '#3b82f6',
            backgroundColor: isDark ? 'rgba(59,130,246,0.18)' : 'rgba(59,130,246,0.12)',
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
          x: { grid: { display: false }, ticks: { color: tickColor } },
          y: { grid: { color: gridColor }, ticks: { color: tickColor } }
        },
        plugins: {
          legend: { labels: { color: tickColor, boxWidth: 10, font: { family: 'Plus Jakarta Sans', size: 12 } } }
        }
      }
    });
  }
}
