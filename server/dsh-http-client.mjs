/** Runs before native DSH boot. Only its Remote mux receives an HTTP fallback. */
export const httpSocketAdapter = `
  if (globalThis.WebSocket) {
    const NativeSocket = globalThis.WebSocket;
    let preferHttp = false;
    class MuxSocket extends EventTarget {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
      readyState = 0; bufferedAmount = 0; protocol = ''; extensions = ''; binaryType = 'blob';
      onopen = null; onmessage = null; onerror = null; onclose = null;
      constructor(url, protocols) {
        super();
        this.url = relocate(url);
        if (new URL(this.url).pathname !== '/dsh/api/remote.mux') return new NativeSocket(this.url, protocols);
        this.abort = new AbortController(); this.pending = Promise.resolve();
        this.pageHide = () => this.close();
        globalThis.addEventListener('pagehide', this.pageHide, {once:true});
        if (preferHttp) { this.fallback(); return; }
        const socket = this.native = new NativeSocket(this.url, protocols);
        // Cold starts compete with plugin downloads. Allow a pending upgrade
        // to finish, while explicit failures still fall back immediately.
        this.timer = setTimeout(() => this.fallback(), 4000);
        socket.addEventListener('open', () => {
          if (this.http || this.readyState !== 0) return;
          clearTimeout(this.timer); this.readyState = 1; this.emit(new Event('open'));
          // Some proxies accept the upgrade but silently discard stream frames.
          if (this.readyState === 1) this.frameTimer = setTimeout(() => {
            preferHttp = true; this.finish(1012, 'Realtime handshake timed out', false);
          }, 5000);
        });
        socket.addEventListener('message', e => { clearTimeout(this.frameTimer); if (!this.http && this.readyState === 1) this.emit(new MessageEvent('message', { data: e.data })); });
        socket.addEventListener('error', () => { if (!this.http && this.readyState === 0) this.fallback(); });
        socket.addEventListener('close', e => {
          if (this.http || this.readyState === 3) return;
          if (this.readyState === 0) { this.fallback(); return; }
          preferHttp = true; this.finish(e.code, e.reason, e.wasClean);
        });
      }
      emit(event) { this.dispatchEvent(event); const handler = this['on' + event.type]; if (typeof handler === 'function') handler.call(this, event); }
      async request(method, body, id = this.channel) {
        const response = await nativeFetch('/dsh/workasis-stream' + (id ? '?id=' + encodeURIComponent(id) : ''), {
          method, credentials: 'same-origin', cache: 'no-store', signal: this.abort.signal,
          ...(body === undefined ? {} : { headers: {'content-type':'application/json'}, body:JSON.stringify(body) }),
        });
        // The channel is already gone or belongs to a different login.
        if ((response.status === 404 || response.status === 410) && id === this.channel) this.channel = undefined;
        if (!response.ok) throw new Error('Realtime carrier unavailable');
        return response;
      }
      async fallback() {
        if (this.http || this.readyState !== 0) return;
        this.http = true; preferHttp = true; clearTimeout(this.timer); this.native?.close();
        try {
          const opened = await this.request('POST', {}, null);
          const value = await opened.json();
          if (!/^[a-f0-9]{48}$/.test(value.id)) throw new Error('Invalid realtime channel');
          this.channel = value.id;
          if (this.readyState === 3) { this.release(); return; }
          this.readyState = 1; this.emit(new Event('open'));
          while (this.readyState === 1) {
            const response = await this.request('GET');
            const { messages } = await response.json();
            if (!Array.isArray(messages) || messages.some(m => typeof m !== 'string')) throw new Error('Invalid realtime frames');
            for (const data of messages) if (this.readyState === 1) this.emit(new MessageEvent('message', {data}));
          }
        } catch { if (this.readyState !== 3) { this.emit(new Event('error')); this.finish(1006, 'Realtime connection lost', false); } }
      }
      send(data) {
        if (this.readyState !== 1) throw new DOMException('Socket is not open', 'InvalidStateError');
        if (!this.http) { this.native.send(data); return; }
        if (typeof data !== 'string') throw new TypeError('Remote frames must be text');
        const bytes = new TextEncoder().encode(data).length;
        if (bytes > 4 * 1024 * 1024 || this.bufferedAmount + bytes > 16 * 1024 * 1024) { this.finish(1009, 'Realtime buffer limit', false); return; }
        this.bufferedAmount += bytes;
        this.pending = this.pending.then(async () => {
          if (this.readyState !== 1) return;
          await this.request('POST', {messages:[data]});
        }).catch(() => { if (this.readyState !== 3) { this.emit(new Event('error')); this.finish(1006, 'Realtime send failed', false); } }).finally(() => { this.bufferedAmount -= bytes; });
      }
      release() {
        if (!this.channel) return;
        const id = this.channel; this.channel = undefined;
        void nativeFetch('/dsh/workasis-stream?id=' + encodeURIComponent(id), {method:'DELETE', credentials:'same-origin',keepalive:true}).catch(()=>{});
      }
      finish(code, reason, wasClean) {
        if (this.readyState === 3) return;
        this.readyState = 3; clearTimeout(this.timer); clearTimeout(this.frameTimer); this.abort.abort(); this.release(); this.native?.close();
        globalThis.removeEventListener('pagehide', this.pageHide);
        this.emit(new CloseEvent('close', {code, reason, wasClean}));
      }
      close(code = 1000, reason = '') { this.finish(code, reason, true); }
    }
    globalThis.WebSocket = MuxSocket;
  }
`;
