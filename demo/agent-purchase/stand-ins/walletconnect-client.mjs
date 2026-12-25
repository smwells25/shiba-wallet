// A STAND-IN for WalletConnect's client for a connecting app, for the checks.
// It has the members agent/walletconnect-wallet.mjs calls on the real client
// (connect, request, disconnect, ping, session.getAll, on and off, and
// core.relayer / core.heartbeat), and plays the wallet's side of the
// connection itself: it approves or declines the proposal, and passes each
// request to a wallet seam implementation (the stand-in wallet) or answers it
// the way a check tells it to. Nothing here reaches a network or loads the
// WalletConnect library.
//
// The wallet's decisions default to the simplest honest ones; a check
// replaces them with the app's own functions (decideProposal and
// decideGetCapabilities of app/src/wallet/walletconnect.ts) where it pins the
// app's behaviour.

/** A small event emitter with the on / off / emit the client's surface needs. */
function emitter() {
  const handlers = new Map();
  return {
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event).add(handler);
      return this;
    },
    off(event, handler) {
      handlers.get(event)?.delete(handler);
      return this;
    },
    emit(event, payload) {
      for (const handler of [...(handlers.get(event) ?? [])]) handler(payload);
    },
    count(event) {
      return handlers.get(event)?.size ?? 0;
    },
    total() {
      let n = 0;
      for (const set of handlers.values()) n += set.size;
      return n;
    },
  };
}

const NEVER = () => new Promise(() => {});

/**
 * @param {object} options
 * @param {object} [options.wallet] a wallet seam implementation that answers the requests (the stand-in wallet)
 * @param {string} options.account the smart account the wallet connects
 * @param {string} [options.owner] the account's owner (the regular account), for a regular-account connection
 * @param {() => number} [options.clock] Unix seconds, for the sessions' expiry
 * @param {object} [options.behaviour] what the wallet side does; may be changed between steps:
 *   - publish: 'ok' (default) | 'never' (the relay never accepts the proposal) | an Error to reject with
 *   - approve: 'smart' (default) | 'regular' | 'decline' | 'never' | (proposal) => session namespaces
 *   - decide: (proposal, choice) => namespaces, used for 'smart' and 'regular' (default: grant what was asked)
 *   - capabilities: (params, smart) => { result } | { error } (default: the app's answer for a smart account)
 *   - answer: (method, params) => undefined (pass to the wallet) | 'never' | 'delete' (the wallet ends the session)
 *       | { result } (answer this result) | { error: { code, message } } (refuse) | { throw: Error } (a library error)
 *       | { promise } (answer when the promise settles)
 *       | { late: ms } (phase 32, slice p32-7e: the wallet acts on the request at once, as a user who approves on
 *         the phone does, so a payment is recorded on the stand-in chain, but its answer reaches the connecting
 *         app only `ms` milliseconds later, or never when `ms` is null: the answer that pass p32-7d saw arrive
 *         after the run had stopped waiting)
 *   - disconnect: 'ok' (default) | 'never'
 *   - ping: 'ok' (default) | 'never' | { error }
 *   - peerName: the wallet's name in its metadata
 *   - stored: sessions the client already holds (for a run that reuses one)
 *   - inspect: (event) => void, told of every request as the wallet's session_request event would carry it
 * @param {{ name: string, description?: string, url?: string, icons?: string[] }} [options.metadata] the connecting
 *   app's metadata, as the real client holds it (client.metadata) and sends it with every proposal (the proposer's
 *   metadata, which the phone's connection sheet shows); default: Scout's name, as before slice p32-6g
 */
export function createStandInWalletConnectClient({
  wallet = null,
  account,
  owner = '0x' + '11'.repeat(20),
  clock = () => Math.floor(Date.now() / 1000),
  behaviour = {},
  metadata = { name: 'Scout (personal agent, demonstration)' },
}) {
  const events = emitter();
  const relayer = emitter();
  const sessions = new Map();
  let topicCount = 0;
  let requestCount = 0;
  /** Everything the client was asked to do, in order (for the checks). */
  const log = { proposals: [], proposers: [], requests: [], disconnects: [], pings: 0, transportClosed: 0, heartbeatStopped: 0, lateAnswers: [] };

  for (const stored of behaviour.stored ?? []) sessions.set(stored.topic, stored);

  const newTopic = () => {
    topicCount += 1;
    return topicCount.toString(16).padStart(64, '0');
  };

  function grant(proposal, choice) {
    if (behaviour.decide) return behaviour.decide(proposal, choice);
    const asked = proposal.optionalNamespaces?.eip155 ?? {};
    const address = choice === 'smart' ? account : owner;
    const smartOnly = ['wallet_sendCalls', 'wallet_getCallsStatus', 'wallet_getCapabilities'];
    const methods = (asked.methods ?? []).filter((m) => choice === 'smart' || !smartOnly.includes(m));
    return { eip155: { chains: ['eip155:11155111'], methods, events: [], accounts: [`eip155:11155111:${address}`] } };
  }

  function makeSession(namespaces) {
    return {
      topic: newTopic(),
      expiry: clock() + 7 * 24 * 3600,
      namespaces,
      self: { metadata: structuredClone(metadata) },
      peer: { metadata: { name: behaviour.peerName ?? 'Shiba Wallet (stand-in)' } },
      choice: null,
    };
  }

  const client = {
    log,
    events,
    /** As the real client's `metadata` (sign-client client.ts): the app's own metadata. */
    metadata: structuredClone(metadata),
    session: {
      getAll: () => [...sessions.values()],
    },
    core: {
      relayer: {
        on: (event, handler) => relayer.on(event, handler),
        off: (event, handler) => relayer.off(event, handler),
        async transportClose() {
          log.transportClosed += 1;
        },
      },
      heartbeat: {
        stop() {
          log.heartbeatStopped += 1;
        },
      },
    },
    on: (event, handler) => events.on(event, handler),
    off: (event, handler) => events.off(event, handler),

    /** Listeners still registered (the connection must remove all of its own at the end). */
    listenerCount: () => events.total() + relayer.total(),

    /** For the checks: what the relay and the wallet would do on their own. */
    emitRelayer: (event, payload) => relayer.emit(event, payload),
    emitSession: (event, payload) => events.emit(event, payload),

    async connect(proposal) {
      log.proposals.push(structuredClone(proposal));
      // What the wallet's side receives as the proposer's metadata (sign-client engine.ts, connect: metadata: this.client.metadata).
      log.proposers.push(structuredClone(client.metadata));
      const publish = behaviour.publish ?? 'ok';
      if (publish === 'never') return NEVER();
      if (publish instanceof Error) throw publish;
      const pairingTopic = newTopic();
      const uri = `wc:${pairingTopic}@2?expiryTimestamp=${clock() + 300}&relay-protocol=irn&symKey=${'ab'.repeat(32)}`;
      return {
        uri,
        approval: async () => {
          const approve = behaviour.approve ?? 'smart';
          if (approve === 'never') return NEVER();
          if (approve === 'decline') throw { code: 5000, message: 'User rejected.' };
          const namespaces = typeof approve === 'function' ? approve(proposal) : grant(proposal, approve);
          const session = makeSession(namespaces);
          session.choice = approve;
          sessions.set(session.topic, session);
          return session;
        },
      };
    },

    async request({ topic, chainId, request, expiry }) {
      requestCount += 1;
      const event = { id: requestCount, topic, params: { chainId, request: structuredClone(request) }, expiry };
      log.requests.push({ topic, chainId, method: request.method, params: structuredClone(request.params), expiry });
      behaviour.inspect?.(event);
      const session = sessions.get(topic);
      if (!session) throw new Error(`No matching key. session topic doesn't exist: ${topic}`);
      const scripted = behaviour.answer?.(request.method, request.params);
      if (scripted === 'never') return NEVER();
      if (scripted === 'delete') {
        sessions.delete(topic);
        // The library rejects the waiting request, then tells the app (engine.ts, onSessionDeleteRequest).
        queueMicrotask(() => events.emit('session_delete', { id: 1, topic }));
        throw { code: 6000, message: 'User disconnected.' };
      }
      if (scripted?.promise) return scripted.promise;
      if (scripted && typeof scripted === 'object' && 'late' in scripted) {
        if (!wallet) throw { code: 4200, message: `The stand-in has no wallet to answer ${request.method}.` };
        const acted = await wallet.request({ chainId, method: request.method, params: request.params });
        log.lateAnswers.push({ method: request.method, ms: scripted.late, answer: structuredClone(acted) });
        if (scripted.late === null) return NEVER();
        return new Promise((resolve, reject) => {
          setTimeout(() => (acted.ok ? resolve(acted.result) : reject({ code: acted.code, message: acted.message })), scripted.late);
        });
      }
      if (scripted?.throw) throw scripted.throw;
      if (scripted && 'error' in scripted) throw scripted.error;
      if (scripted && 'result' in scripted) return scripted.result;
      if (request.method === 'wallet_getCapabilities') {
        const smart = session.choice === 'smart';
        const answer = behaviour.capabilities
          ? behaviour.capabilities(request.params, smart)
          : { result: smart ? { '0xaa36a7': { atomic: { status: 'supported' } } } : {} };
        if ('error' in answer) throw answer.error;
        return answer.result;
      }
      if (!wallet) throw { code: 4200, message: `The stand-in has no wallet to answer ${request.method}.` };
      const answer = await wallet.request({ chainId, method: request.method, params: request.params });
      if (answer.ok) return answer.result;
      throw { code: answer.code, message: answer.message };
    },

    async disconnect({ topic, reason }) {
      log.disconnects.push({ topic, reason });
      if ((behaviour.disconnect ?? 'ok') === 'never') return NEVER();
      sessions.delete(topic);
    },

    async ping({ topic }) {
      log.pings += 1;
      const ping = behaviour.ping ?? 'ok';
      if (ping === 'never') return NEVER();
      if (ping?.error) throw ping.error;
      if (!sessions.has(topic)) throw new Error(`No matching key. session or pairing topic doesn't exist: ${topic}`);
    },

    /** Counts of the requests sent, by method (to prove nothing is retried). */
    countOf(method) {
      return log.requests.filter((r) => r.method === method).length;
    },
  };
  return client;
}
