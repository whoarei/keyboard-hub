export const MAX_MACRO_EVENTS = 1000;
const elapsed = (from, to) => Math.min(65535, Math.max(0, Math.round(to - from)));

// The capture clock is the browser event clock. Rendering and persistence run
// outside the key handler. Reserve a delay and a release per held key.
export class Recorder {
  #held = new Set();
  #last = 0;
  #macro = null;
  get active() {
    return !!this.#macro;
  }
  get macro() {
    return this.#macro;
  }
  start(macro, now = performance.now()) {
    this.#macro = macro;
    this.#last = now;
    this.#held.clear();
  }
  capture(event) {
    if (!this.active || event.repeat) return;
    const down = event.type === 'keydown',
      code = event.code || event.key;
    if (down && event.key === 'Escape') {
      event.preventDefault();
      return '录制已停止';
    }
    if (down === this.#held.has(code)) return;
    event.preventDefault();
    const events = this.#macro.events;
    const time = event.timeStamp;
    const delay = events.length ? elapsed(this.#last, time) : 0;
    const reserve = (this.#held.size + (down ? 1 : -1)) * 2;
    if (events.length + (delay > 0 ? 2 : 1) + reserve > MAX_MACRO_EVENTS) return '宏事件已达上限，录制已停止';
    if (down) this.#held.add(code);
    else this.#held.delete(code);
    if (delay > 0) events.push({ type: '延时', value: delay });
    events.push({ type: down ? '按下' : '释放', value: code });
    this.#last = time;
  }
  stop(now = performance.now()) {
    const held = this.#held.size;
    if (held) {
      const delay = elapsed(this.#last, now);
      if (delay > 0) this.#macro.events.push({ type: '延时', value: delay });
      for (const value of this.#held) this.#macro.events.push({ type: '释放', value });
    }
    this.#held.clear();
    this.#macro = null;
    return held;
  }
}
