// 真实键盘验收状态：输入仍在使用时持续检查；驱动主动收键盘时允许输入框卸载。
export class KeyboardStatus {
  states = new Map();
  latest;
  constructor(status) { this.status = status; }

  beginDismissal(mode) {
    const event = this.latest;
    if (!event?.open || event.mode !== mode || !event.inputVisible || !event.previewStable || !event.keyboardSettled) return false;
    const key = event.path + '|' + event.mode;
    if (!this.status.keyboardCases.includes(key)) return false;
    this.states.get(key).dismissing = true;
    return true;
  }

  observe(event) {
    if (event.type !== 'keyboard') return;
    // 观察器的独立HTTP请求可能乱序；原始日志照存，旧采样不能覆盖最新状态。
    if (event.time < this.latest?.time) return;
    const key = event.path + '|' + event.mode;
    const previous = this.states.get(key);
    const state = { open: event.open, dismissing: event.open && previous?.open ? previous.dismissing : false };
    this.states.set(key, state);
    this.latest = event;
    if (!event.open) return;
    const failed = !event.previewStable || (!event.inputVisible && !state.dismissing);
    if (failed) this.status.keyboardCases = this.status.keyboardCases.filter(value => value !== key);
    else if (event.inputVisible && event.previewStable && event.keyboardSettled && !this.status.keyboardCases.includes(key)) this.status.keyboardCases.push(key);
    this.status.keyboardPaths = [...new Set(this.status.keyboardCases.map(key => key.slice(0, key.lastIndexOf('|'))))];
    this.status.keyboard = this.status.keyboardCases.length > 0;
  }
}
