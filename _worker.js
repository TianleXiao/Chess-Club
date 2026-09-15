export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.pathname === '/api/ping') {
      return new Response(JSON.stringify({ ok: true, fn: 'WORKER_RUNS', kv: typeof env.CHESS_AUTH, ts: Date.now() }), { headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('static', { headers: { 'Content-Type': 'text/plain' } });
  }
};
