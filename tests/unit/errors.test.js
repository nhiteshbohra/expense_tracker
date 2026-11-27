'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { AppError, asyncHandler, errorHandler } = require('../../src/utils/errors');

function createMockRes() {
  const res = {
    statusCode: 200,
    headersSent: false,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  return res;
}

describe('errors utility', () => {
  it('AppError captures statusCode, code, and message', () => {
    const err = new AppError('Not found', 404, 'NOT_FOUND');
    assert.equal(err.name, 'AppError');
    assert.equal(err.statusCode, 404);
    assert.equal(err.code, 'NOT_FOUND');
    assert.equal(err.message, 'Not found');
  });

  it('asyncHandler forwards rejected promises to next()', async () => {
    const expected = new Error('boom');
    let caught = null;
    const handler = asyncHandler(async () => {
      throw expected;
    });
    await handler({}, {}, (err) => {
      caught = err;
    });
    assert.equal(caught, expected);
  });

  it('errorHandler maps AppError, body-parser, SQLite constraints, and unknown errors', () => {
    const res1 = createMockRes();
    errorHandler(new AppError('Bad wallet', 400, 'UNKNOWN_WALLET'), {}, res1, () => {});
    assert.equal(res1.statusCode, 400);
    assert.deepEqual(res1.body, { error: 'Bad wallet', code: 'UNKNOWN_WALLET' });

    const res2 = createMockRes();
    errorHandler({ type: 'entity.parse.failed' }, {}, res2, () => {});
    assert.equal(res2.statusCode, 400);
    assert.equal(res2.body.code, 'INVALID_JSON');

    const res3 = createMockRes();
    errorHandler({ type: 'entity.too.large' }, {}, res3, () => {});
    assert.equal(res3.statusCode, 413);
    assert.equal(res3.body.code, 'PAYLOAD_TOO_LARGE');

    const res4 = createMockRes();
    errorHandler(
      { code: 'ERR_SQLITE_ERROR', errcode: 2067, message: 'UNIQUE constraint failed: wallets.name' },
      {},
      res4,
      () => {}
    );
    assert.equal(res4.statusCode, 409);
    assert.equal(res4.body.code, 'CONFLICT');

    const res5 = createMockRes();
    errorHandler(
      { code: 'ERR_SQLITE_ERROR', errcode: 275, message: 'CHECK constraint failed' },
      {},
      res5,
      () => {}
    );
    assert.equal(res5.statusCode, 400);
    assert.equal(res5.body.code, 'CONSTRAINT_ERROR');

    const res6 = createMockRes();
    errorHandler(new Error('sensitive internal trace'), {}, res6, () => {});
    assert.equal(res6.statusCode, 500);
    assert.deepEqual(res6.body, { error: 'Internal server error', code: 'INTERNAL_ERROR' });
  });
});
