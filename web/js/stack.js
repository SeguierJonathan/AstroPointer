// Pilote du Web Worker d'empilement (stack-worker.js).
export class Stacker extends EventTarget {
  constructor() {
    super();
    this.worker = null;
    this.running = false;
    this.result = null;
  }

  ensure() {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL('./stack-worker.js', import.meta.url));
    this.worker.onmessage = e => {
      const m = e.data;
      if (m.op === 'done') { this.running = false; this.result = m; }
      if (m.op === 'error') this.running = false;
      this.dispatchEvent(new CustomEvent(m.op, { detail: m }));
    };
    this.worker.onerror = e => {
      this.running = false;
      this.dispatchEvent(new CustomEvent('error', { detail: { msg: e.message || 'erreur du module d\'empilement' } }));
    };
    return this.worker;
  }

  /** lights / darks : [{ id, blob }] */
  stack(lights, darks, opts) {
    this.running = true;
    this.ensure().postMessage({ op: 'stack', lights, darks, ...opts });
  }

  cancel() { this.worker?.postMessage({ op: 'cancel' }); }
  render(opts) { this.worker?.postMessage({ op: 'render', opts }); }
  exportPng(opts) { this.worker?.postMessage({ op: 'export', opts }); }
}
