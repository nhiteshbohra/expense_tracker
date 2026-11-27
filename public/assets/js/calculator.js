'use strict';

/**
 * Safely evaluate a basic arithmetic expression (+, -, *, /) using recursive-descent parsing.
 * Avoids eval() and Function() for security.
 */
export function evaluateExpression(rawExpr) {
  let expr = String(rawExpr || '').replace(/\s+/g, '').replace(/[+\-*/]+$/, '');
  if (!expr || expr === '.' || !/^[0-9+\-*/.()]+$/.test(expr)) {
    const fallback = parseFloat(expr);
    return Number.isFinite(fallback) ? Math.round(fallback * 100) / 100 : 0;
  }

  let pos = 0;

  function parseExpression() {
    let left = parseTerm();
    while (pos < expr.length && (expr[pos] === '+' || expr[pos] === '-')) {
      const op = expr[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parseFactor();
    while (pos < expr.length && (expr[pos] === '*' || expr[pos] === '/')) {
      const op = expr[pos++];
      const right = parseFactor();
      if (op === '/') {
        if (right === 0) return NaN;
        left /= right;
      } else {
        left *= right;
      }
    }
    return left;
  }

  function parseFactor() {
    if (expr[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (expr[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    if (expr[pos] === '(') {
      pos++;
      const val = parseExpression();
      if (expr[pos] === ')') pos++;
      return val;
    }
    const start = pos;
    while (pos < expr.length && /[0-9.]/.test(expr[pos])) {
      pos++;
    }
    if (start === pos) return NaN;
    return parseFloat(expr.slice(start, pos));
  }

  const result = parseExpression();
  if (!Number.isFinite(result)) return 0;
  return Math.round(result * 100) / 100;
}

/**
 * Pure key transition for the in-app calculator keypad.
 * Rejects duplicate decimal points in the current operand and handles C / ⌫ / =.
 */
export function applyCalcKey(currentExpr, key) {
  const cur = String(currentExpr || '');
  if (key === 'C') return '';
  if (key === '⌫' || key === 'Backspace') {
    return cur.length > 0 ? cur.slice(0, -1) : '';
  }
  if (key === '=') {
    const res = evaluateExpression(cur);
    return res === 0 && cur === '' ? '0' : String(res);
  }
  if (key === '.') {
    const lastSegment = cur.split(/[+\-*/]/).pop() || '';
    if (lastSegment.includes('.')) return cur;
    return cur === '' || /[+\-*/]$/.test(cur) ? cur + '0.' : cur + '.';
  }
  if (/^[+\-*/]$/.test(key)) {
    if (cur === '') return key === '-' ? '-' : '';
    if (/[+\-*/]$/.test(cur)) return cur.slice(0, -1) + key;
    return cur + key;
  }
  if (/^[0-9]$/.test(key)) {
    return cur + key;
  }
  return cur;
}

export function pressKey(key) {
  const display = document.getElementById('calc-input');
  if (!display) return '';
  display.value = applyCalcKey(display.value, key);
  return display.value;
}

export const handleCalcPress = pressKey;
