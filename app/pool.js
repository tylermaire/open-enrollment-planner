// A few Python workers sharing one list of jobs. Jobs for an outdated plan are dropped.
export class Pool {
  constructor(size, onReady, onFail) {
    this.size = size; this.jobs = []; this.waiting = new Map(); this.idle = []; this.next = 1;
    this.onReady = onReady; this.onFail = onFail; this.live = 0;
    this.add();
  }
  add() {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => {
      if (data.ready) {
        this.live += 1; this.idle.push(w);
        if (this.live === 1) { this.onReady(); for (let i = 1; i < this.size; i++) this.add(); }
        this.pump(); return;
      }
      if (data.failed) { if (!this.live) this.onFail(data.failed); return; }
      const job = this.waiting.get(data.id); this.waiting.delete(data.id); this.idle.push(w);
      if (data.error) job.no(new Error(data.error)); else job.yes(data.out);
      this.pump();
    };
    w.onerror = (e) => { if (!this.live) this.onFail(e.message || 'The Python worker did not start.'); };
  }
  run(fn, args, { tag = '', low = false } = {}) {
    return new Promise((yes, no) => {
      const job = { id: this.next++, fn, args, tag, low, yes, no };
      if (low) this.jobs.push(job); else { const i = this.jobs.findIndex((j) => j.low); this.jobs.splice(i < 0 ? this.jobs.length : i, 0, job); }
      this.pump();
    });
  }
  drop(tag) { this.jobs = this.jobs.filter((j) => j.tag !== tag); }
  pump() {
    while (this.idle.length && this.jobs.length) {
      const w = this.idle.shift(), job = this.jobs.shift();
      this.waiting.set(job.id, job);
      w.postMessage({ id: job.id, fn: job.fn, args: job.args });
    }
  }
}
