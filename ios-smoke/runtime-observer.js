// 仅独立 CI 诊断包加载。记录导航和运行错误，不执行项目操作、不读取提供商配置或资源正文。
(() => {
  const report = event => {
    fetch('http://127.0.0.1:9394/events', {
      method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ time: Date.now(), path: location.pathname, ...event }),
    }).catch(() => {});
  };
  window.addEventListener('error', event => report({ type: 'error', message: event.message, stack: event.error?.stack }));
  window.addEventListener('unhandledrejection', event => report({ type: 'rejection', message: String(event.reason), stack: event.reason?.stack }));
  for (const operation of ['pushState', 'replaceState']) {
    const original = history[operation];
    history[operation] = function (...args) {
      report({ type: 'history-before', operation, target: String(args[2]) });
      try { const value = original.apply(this, args); report({ type: 'history-after', operation }); return value; }
      catch (error) { report({ type: 'history-error', operation, message: String(error) }); throw error; }
    };
  }
  report({ type: 'capabilities', secure: isSecureContext, uuid: typeof crypto.randomUUID, origin: location.origin });
  let previous = '';
  setInterval(() => {
    const state = { path: location.pathname, layout: document.querySelector('[data-app-entry]')?.getAttribute('data-app-entry'), editor: !!document.querySelector('.mobile-editor'), htmlProjects: document.querySelectorAll('.project-list-item').length };
    const serialized = JSON.stringify(state);
    if (previous !== serialized) { previous = serialized; report({ type: 'ui-state', ...state }); }
  }, 250);
})();
