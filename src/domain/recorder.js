export const MAX_MACRO_EVENTS = 1000;
const elapsed = (from, to) => Math.min(65535, Math.max(0, Math.round(to - from)));

// The capture clock is the browser event clock. Rendering and persistence run
// outside the key handler. Reserve a delay and a release per held key.
export class Recorder {
  #held = new Set();
  #last = 0;
  #macro = null;
  #events = [];
  get active() {
    return !!this.#macro;
  }
  // Other profile changes may be saved during capture. Keep the open key
  // sequence private until every press has a corresponding release.
  eventsFor(macro) {
    return this.active && macro === this.#macro ? this.#events : macro.events;
  }
  get events() {
    return this.#events;
  }
  start(macro, now = performance.now()) {
    this.#macro = macro;
    this.#events = macro.events.slice();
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
    const events = this.#events;
    const time = event.timeStamp;
    const delay = events.length ? elapsed(this.#last, time) : 0;
    const reserve = (this.#held.size + (down ? 1 : -1)) * 2;
    if (events.length + (events.length ? 2 : 1) + reserve > MAX_MACRO_EVENTS)
      return '宏事件已达上限，录制已停止';
    if (down) this.#held.add(code);
    else this.#held.delete(code);
    // An omitted delay between actions would be encoded as 10, even if
    // both browser events had exactly the same timestamp.
    if (events.length) events.push({ type: '延时', value: delay });
    events.push({ type: down ? '按下' : '释放', value: code });
    this.#last = time;
  }
  stop(now = performance.now()) {
    if (!this.active) return 0;
    const held = this.#held.size;
    if (held) {
      const delay = elapsed(this.#last, now);
      let first = true;
      for (const value of this.#held) {
        this.#events.push({ type: '延时', value: first ? delay : 0 }, { type: '释放', value });
        first = false;
      }
    }
    this.#macro.events = this.#events;
    this.#events = [];
    this.#held.clear();
    this.#macro = null;
    return held;
  }
}
