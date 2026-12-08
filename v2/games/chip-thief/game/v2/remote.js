// Chip Thief V2 - a GameServer that lives somewhere else (DEV-010). The same four calls as LocalServer (server.js),
// sent as JSON over HTTP. With this in place the browser generates no outcomes and holds no money: it asks, and shows.
//
//   POST <base>/open      { session, market }                      -> { balance, modelVersion, counts, pending }
//   POST <base>/spin      { session, requestId, stake }            -> { requestId, outcome, balanceBefore, balanceAfter, spinsDone }
//   POST <base>/progress  { session, requestId, spinsDone }        -> {}
//   POST <base>/settle    { session, requestId }                   -> {}
//   POST <base>/buy       { session, requestId, stake, option }    -> as /spin, for a bought round (markets that allow it)
// A refusal comes back as HTTP 409 with { code, message } (code: insufficient | stake | busy | option). Everything else that
// goes wrong (no answer, a timeout, a 5xx, an answer that is not JSON) is reported as 'network': the client cannot know
// whether the request was carried out, so the store repeats it with the SAME requestId and the server answers the same.
//
// tools/mock_server.mjs is a stand-in for an operator's game server. A real integration adds what cannot be built
// or tested here: player authentication, the operator's wallet, a certified RNG, logging and regulatory reporting.
import { ServerError } from './errors.js?v=20261208153020';

export class RemoteServer {
  constructor({ base, session, market = 'GB', fetchFn = (...a) => fetch(...a), timeoutMs = 8000 }) { Object.assign(this, { base, session, market, fetchFn, timeoutMs }); }
  async call(path, body) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), this.timeoutMs); let res;
    try { res = await this.fetchFn(this.base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: this.session, ...body }), signal: stop.signal }); }
    catch (e) { throw new ServerError('network', 'no answer from the game server'); }
    finally { clearTimeout(timer); }
    let data = null; try { data = await res.json(); } catch (e) { /* not JSON: treated as a lost answer below */ }
    if (res.status === 409 && data && ['insufficient', 'stake', 'busy', 'option'].includes(data.code)) throw new ServerError(data.code, data.message || data.code);
    if (!res.ok || data === null) throw new ServerError('network', 'the game server did not give a usable answer (' + res.status + ')');
    return data;
  }
  open() { return this.call('/open', { market: this.market }); }
  spin({ requestId, stake }) { return this.call('/spin', { requestId, stake }); }
  buy({ requestId, stake, option }) { return this.call('/buy', { requestId, stake, option }); }
  progress(requestId, spinsDone) { return this.call('/progress', { requestId, spinsDone }); }
  settle(requestId) { return this.call('/settle', { requestId }); }
}
