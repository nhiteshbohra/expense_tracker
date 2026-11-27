'use strict';

function createSseService() {
  const clients = new Set();

  function addClient(req, res) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    res.write(': connected\n\n');

    let cleaned = false;
    const client = { res, hb: null, cleanup: null };

    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      if (client.hb) {
        clearInterval(client.hb);
        client.hb = null;
      }
      clients.delete(client);
      req.off?.('close', cleanup);
      req.off?.('error', cleanup);
      res.off?.('close', cleanup);
      res.off?.('error', cleanup);
    }

    client.cleanup = cleanup;
    client.hb = setInterval(() => {
      try {
        res.write(': heartbeat\n\n');
      } catch (_) {
        cleanup();
      }
    }, 25000);
    if (typeof client.hb.unref === 'function') {
      client.hb.unref();
    }

    req.on('close', cleanup);
    req.on('error', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);

    clients.add(client);
    return client;
  }

  function broadcast(type, payload = {}) {
    const frame = `event: update\ndata: ${JSON.stringify({ type, payload })}\n\n`;
    for (const client of [...clients]) {
      try {
        client.res.write(frame);
      } catch (_) {
        client.cleanup();
      }
    }
  }

  function close() {
    for (const client of [...clients]) {
      client.cleanup();
      try {
        client.res.end();
      } catch (_) {}
    }
  }

  function getClientCount() {
    return clients.size;
  }

  return {
    addClient,
    broadcast,
    close,
    getClientCount
  };
}

module.exports = { createSseService };
