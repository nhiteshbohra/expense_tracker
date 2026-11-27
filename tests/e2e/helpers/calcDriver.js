import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { PROJECT_ROOT } from './testServer.js';

function createElementStub(id) {
  return {
    id,
    value: '',
    textContent: '',
    innerText: '',
    innerHTML: '',
    style: {},
    dataset: {},
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() {
        return false;
      }
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true;
    },
    focus() {},
    blur() {},
    setAttribute() {},
    getAttribute() {
      return null;
    }
  };
}

function createDocumentShim() {
  const elements = new Map([
    ['calc-input', createElementStub('calc-input')],
    ['calc-preview', createElementStub('calc-preview')],
    ['calc-result', createElementStub('calc-result')],
    ['calc-display', createElementStub('calc-display')]
  ]);

  return {
    _elements: elements,
    getElementById(id) {
      return elements.get(id) ?? null;
    },
    querySelector(selector) {
      if (typeof selector === 'string' && selector.startsWith('#')) {
        return elements.get(selector.slice(1)) ?? null;
      }
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      return createElementStub(tag);
    },
    addEventListener() {},
    removeEventListener() {}
  };
}

function hasRelativeImport(code) {
  return /\bfrom\s+['"]\.\.?\//.test(code) || /\bimport\s*\(\s*['"]\.\.?\//.test(code) || /\bimport\s+['"]\.\.?\//.test(code);
}

function pickExport(mod, names) {
  for (const name of names) {
    if (typeof mod?.[name] === 'function') return { name, fn: mod[name] };
    if (typeof mod?.default?.[name] === 'function') return { name, fn: mod.default[name] };
  }
  return null;
}

export async function loadCalculatorDriver(server) {
  const res = await server.rawRequest('/assets/js/calculator.js');
  assert.equal(
    res.status,
    200,
    'M2 public/assets/js/calculator.js must be served at /assets/js/calculator.js'
  );

  const ct = res.headers.get('content-type') || '';
  assert.match(ct, /javascript/i, `Expected JavaScript Content-Type for /assets/js/calculator.js, got "${ct}"`);

  const hadOwnDocument = Object.prototype.hasOwnProperty.call(globalThis, 'document');
  const previousDocument = globalThis.document;
  const docShim = createDocumentShim();
  globalThis.document = docShim;

  let mod;
  try {
    if (!hasRelativeImport(res.text)) {
      const dataUrl = `data:text/javascript;base64,${Buffer.from(res.text, 'utf8').toString('base64')}`;
      mod = await import(dataUrl);
    } else {
      const diskPath = path.join(PROJECT_ROOT, 'public', 'assets', 'js', 'calculator.js');
      mod = await import(`${pathToFileURL(diskPath).href}?t=${Date.now()}`);
    }
  } catch (err) {
    if (hadOwnDocument) {
      globalThis.document = previousDocument;
    } else {
      delete globalThis.document;
    }
    throw err;
  }

  const calcInput = docShim.getElementById('calc-input');

  // If module exports a factory like createCalculator(), instantiate it
  const factory = pickExport(mod, ['createCalculator', 'initCalculator']);
  const instance = factory ? factory.fn({ input: calcInput, document: docShim }) : null;
  const searchTarget = instance && typeof instance === 'object' ? { ...mod, ...instance } : mod;

  const evalCandidate = pickExport(searchTarget, [
    'evaluateExpression',
    'evaluateCalcExpression',
    'calculate',
    'evaluate',
    'evaluateCalc'
  ]);
  const keyCandidate = pickExport(searchTarget, [
    'pressKey',
    'applyCalcKey',
    'handleCalcInput',
    'appendCalcKey',
    'calcPress',
    'press'
  ]);
  const getValCandidate = pickExport(searchTarget, ['getValue', 'getDisplay', 'getExpression']);
  const setValCandidate = pickExport(searchTarget, ['setValue', 'setDisplay', 'setExpression']);

  const readInput = () => {
    if (getValCandidate) {
      const v = getValCandidate.fn();
      if (v != null) return String(v);
    }
    return String(calcInput.value ?? '');
  };

  const writeInput = (val) => {
    const str = String(val ?? '');
    calcInput.value = str;
    if (setValCandidate) {
      setValCandidate.fn(str);
    }
  };

  const evaluate = () => {
    if (!evalCandidate) {
      throw new Error(
        `calculator.js does not export a recognized evaluate function. Found exports: [${Object.keys(searchTarget || {}).join(', ')}]`
      );
    }

    const expr = readInput();
    const { name, fn } = evalCandidate;

    let result;
    if (name === 'evaluateCalc' && fn.length === 0) {
      result = fn();
    } else if (fn.length >= 1 || name !== 'evaluateCalc') {
      result = fn(expr);
    } else {
      result = fn();
    }

    return result;
  };

  const press = (key) => {
    if (key === '=') {
      const result = evaluate();
      const next = result === 0 && readInput() === '' ? '0' : String(result);
      writeInput(next);
      return next;
    }

    if (!keyCandidate) {
      throw new Error(
        `calculator.js does not export a recognized key handler (pressKey/applyCalcKey/calcPress). Found exports: [${Object.keys(searchTarget || {}).join(', ')}]`
      );
    }

    const { fn } = keyCandidate;
    if (fn.length >= 2) {
      const next = fn(readInput(), key);
      writeInput(next);
      return readInput();
    }

    const before = readInput();
    const ret = fn(key);
    if (typeof ret === 'string' && readInput() === before && key !== 'C' && ret !== before) {
      writeInput(ret);
    } else if (typeof ret === 'string' && fn === searchTarget.applyCalcKey && readInput() === before) {
      writeInput(ret);
    }
    return readInput();
  };

  const pressSequence = (keys) => {
    for (const k of keys) {
      press(k);
    }
    return readInput();
  };

  const dispose = () => {
    writeInput('');
    if (hadOwnDocument) {
      globalThis.document = previousDocument;
    } else {
      delete globalThis.document;
    }
  };

  return {
    press,
    pressSequence,
    evaluate,
    getValue: readInput,
    setValue: writeInput,
    dispose,
    exports: mod
  };
}
