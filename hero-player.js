// Sound-off home video for phones that refuse to start a video by themselves (iPhone Low Power Mode, data savers).
// It downloads a light copy of the real video and draws its frames one by one, so no tap is needed.
// If a phone can't do that, onFail runs and the moving-picture pieces take over.
window.HeroPlayer = class {
  static get supported(){ return 'VideoDecoder' in window && 'EncodedVideoChunk' in window && !!window.ReadableStream; }

  constructor(url, after, onFail){
    this.url = url; this.after = after; this.onFail = onFail;
    this.samples = []; this.head = null; this.done = false;   // downloaded frames stay in memory for the next loops
    this.running = false; this.loading = false;
    this.stats = { drawn:0, late:0, waits:0, mbps:0, restarts:0 };
  }

  async load(){
    if (this.loading || this.done) return;
    this.loading = true;
    let buf = new Uint8Array(0), at = 0, need = 0, got = 0;
    const t0 = performance.now();
    try {
      const r = await fetch(this.url);
      if (!r.ok) throw new Error(r.status);
      const reader = r.body.getReader();
      this.samples.length = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length;
        const joined = new Uint8Array(buf.length - at + value.length);
        joined.set(buf.subarray(at)); joined.set(value, buf.length - at);
        buf = joined; at = 0;
        if (!need && buf.length >= 4) need = new DataView(buf.buffer).getUint32(0, true);
        if (!this.head && need && buf.length >= 4 + need) {
          const h = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + need)));
          h.keys = new Set(h.keys);
          h.desc = Uint8Array.from(h.desc.match(/../g), x => parseInt(x, 16));
          at = 4 + need; this.head = h;
        }
        if (this.head) {
          while (this.samples.length < this.head.sizes.length) {
            const n = this.head.sizes[this.samples.length];
            if (buf.length - at < n) break;
            this.samples.push(buf.slice(at, at + n)); at += n;
          }
        }
        this.stats.mbps = got * 8 / 1000 / Math.max(1, performance.now() - t0);
      }
      this.done = !!this.head && this.samples.length === this.head.sizes.length;
    } catch (e) {}
    this.loading = false;
    if (!this.done) { this.head = null; if (this.running) setTimeout(() => this.running && this.load(), 1500); }
  }

  start(){
    if (this.running) return;
    this.running = true;
    this.canvas = this.after.ownerDocument.createElement('canvas');
    this.canvas.className = 'poster'; this.canvas.style.visibility = 'hidden';
    this.after.after(this.canvas);
    this.ctx = null; this.fails = 0;
    this.reset(0);
    this.load();
    const loop = now => { if (!this.running) return; this.tick(now); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  // Fresh decoder, starting from frame n (which must be a key frame).
  reset(n){
    this.closeDecoder();
    this.next = n; this.shown = n - 1; this.clock = null; this.fedAt = 0;
  }
  closeDecoder(){
    (this.ready || []).forEach(f => f.close());
    this.ready = [];
    const d = this.dec; this.dec = null;
    if (d && d.state !== 'closed') try { d.close(); } catch (e) {}
  }
  trouble(){
    if (!this.running) return;
    this.stats.restarts++;
    if (++this.fails > 3) { this.stop(); this.onFail(); } else this.reset(0);
  }
  open(){
    const h = this.head;
    const dec = this.dec = new VideoDecoder({
      output: f => { if (dec === this.dec) this.ready.push(f); else f.close(); },
      error: () => { if (dec === this.dec) { this.dec = null; this.trouble(); } }
    });
    dec.configure({ codec: h.codec, codedWidth: h.w, codedHeight: h.h, description: h.desc, optimizeForLatency: true });
    if (!this.ctx) { this.canvas.width = h.w; this.canvas.height = h.h; this.ctx = this.canvas.getContext('2d', { alpha: false }); }
  }

  tick(now){
    const h = this.head;
    if (!h) return;
    const total = h.sizes.length, gap = 1000 / h.fps;
    const buffered = this.done ? Infinity : this.samples.length - this.next;
    try {
      if (!this.dec) {
        if (buffered < h.fps * 1.5) return;                       // 1.5 seconds in hand before the first frame
        this.open();
      }
      // Keep a few frames decoded ahead.
      while (this.dec && this.ready.length + this.dec.decodeQueueSize < 5 && this.next - this.shown < 9 && (this.done || this.next < this.samples.length)) {
        const i = this.next % total;
        this.dec.decode(new EncodedVideoChunk({ type: h.keys.has(i) ? 'key' : 'delta', timestamp: Math.round(this.next * gap * 1000), data: this.samples[i] }));
        this.next++;
        if (!this.fedAt) this.fedAt = now;
      }
    } catch (e) { return this.trouble(); }

    if (this.clock === null) {
      if (this.ready.length >= 3 && (this.done || this.samples.length - this.shown > h.fps)) this.clock = now - (this.shown + 1) * gap;
      else { if (this.fedAt && now - this.fedAt > 3000 && !this.ready.length) this.trouble(); return; }
    }
    let due = Math.floor((now - this.clock) / gap + 0.02);
    if (due <= this.shown) return;
    if (due - this.shown > 8) { this.clock = now - (this.shown + 1) * gap; due = this.shown + 1; }   // back from another app

    let frame = null;
    while (this.ready.length && Math.round(this.ready[0].timestamp / 1000 / gap) <= due) {
      if (frame) { frame.close(); this.stats.late++; }
      frame = this.ready.shift();
    }
    if (!frame) {                                                  // nothing ready: hold this frame, carry on from it
      this.stats.waits++;
      if (!this.done && this.next >= this.samples.length) { this.clock = null; this.fedAt = 0; }
      else { this.clock = now - (this.shown + 1) * gap; if (this.fedAt && now - this.lastDraw > 3000) this.trouble(); }
      return;
    }
    this.shown = Math.round(frame.timestamp / 1000 / gap);
    this.ctx.drawImage(frame, 0, 0, h.w, h.h);
    frame.close();
    this.lastDraw = now; this.stats.drawn++;
    if (this.stats.drawn % 48 === 0) this.fails = 0;
    if (this.canvas.style.visibility) this.canvas.style.visibility = '';
  }

  stop(){
    if (!this.running) return;
    this.running = false;
    this.closeDecoder();
    const c = this.canvas; setTimeout(() => c.remove(), 500);
  }
};
