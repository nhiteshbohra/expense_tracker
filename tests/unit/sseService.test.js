'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createSseService } = require('../../src/services/sseService');

function createMockStream() {
  const req = new EventEmitter();
  const res = new EventEmitter();
  res.headers = {};
  res.chunks = [];
  res.ended = false;
  res.setHeader = (k, v) => {
    res.headers[k] = v;
  };
  res.flushHeaders = () => {};
  res.write = (chunk) => {
    if (res.throwOnWrite) throw new Error('broken pipe');
    res.chunks.push(chunk);
    return true;
  };
  res.end = () => {
    res.ended = true;
  };
  return { req, res };
}

describe('sseService', () => {
  it('registers SSE clients, emits event: update frames, cleans dead clients, and closes cleanly', () => {
    const sse = createSseService();
    const { req: req1, res: res1 } = createMockStream();
    const { req: req2, res: res2 } = createMockStream();

    sse.addClient(req1, res1);
    sse.addClient(req2, res2);
    assert.equal(sse.getClientCount(), 2);
    assert.equal(res1.headers['Content-Type'], 'text/event-stream');
    assert.equal(res1.chunks[0], ': connected\n\n');

    res2.throwOnWrite = true;
    sse.broadcast('transaction_created', { id: 42 });

    assert.equal(sse.getClientCount(), 1);
    assert.equal(
      res1.chunks[1],
      'event: update\ndata: {"type":"transaction_created","payload":{"id":42}}\n\n'
    );

    req1.emit('close');
    assert.equal(sse.getClientCount(), 0);

    const { req: req3, res: res3 } = createMockStream();
    sse.addClient(req3, res3);
    assert.equal(sse.getClientCount(), 1);
    sse.close();
    assert.equal(sse.getClientCount(), 0);
    assert.equal(res3.ended, true);
  });
});
