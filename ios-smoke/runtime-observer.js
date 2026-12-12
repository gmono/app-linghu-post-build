// 仅独立 CI 诊断包加载。记录导航和运行错误，不执行项目操作、不读取提供商配置或资源正文。
(() => {
  const report = event => {
    fetch('http://127.0.0.1:9394/events', {
      method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ time: Date.now(), path: location.pathname, ...event }),
    }).catch(() => {});
  };
  // 只记录原生检查的固定token，不记录普通用户输入，不阻止或合成任何事件。
  const observeSendInput = event => {
    const button = event.composedPath().find(node => node?.matches?.('.agent-send-button'));
    if (!button) return;
    const composer = button.closest('.mobile-conversation');
    const token = composer?.querySelector('textarea')?.value?.trim();
    if (!/^native-\d+$/.test(token ?? '')) return;
    report({ type: 'native-send-input', event: event.type, token, trusted: event.isTrusted, eventTimestamp: event.timeStamp, sampledMonotonicMs: performance.now(), disabled: button.disabled === true });
  };
  for (const type of ['pointerdown', 'pointerup', 'click']) document.addEventListener(type, observeSendInput, { capture: true, passive: true });
  let previousTick = performance.now();
  setInterval(() => {
    const sampled = performance.now(), elapsedMs = sampled - previousTick; previousTick = sampled;
    if (elapsedMs > 1250 && document.querySelector('.mobile-editor')) report({ type: 'webview-loop-delay', elapsedMs, sampledMonotonicMs: sampled });
  }, 1000);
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
  setTimeout(() => {
    const units = {};
    for (const unit of ['vh', 'svh', 'lvh', 'dvh']) {
      const probe = document.createElement('div');
      probe.style.cssText = `position:absolute;top:0;left:0;width:0;height:100${unit};visibility:hidden;pointer-events:none`;
      document.body.append(probe); units[unit] = probe.getBoundingClientRect().height; probe.remove();
    }
    report({type:'host-geometry',units,htmlHeight:document.documentElement.clientHeight,bodyHeight:document.body.clientHeight,screenHeight:screen.height,innerHeight});
  }, 1500);
  let previous = '';
  setInterval(() => {
    const app = document.querySelector('ion-app'), root = document.getElementById('root');
    const state = { path: location.pathname, layout: document.querySelector('[data-app-entry]')?.getAttribute('data-app-entry'), editor: !!document.querySelector('.mobile-editor'), htmlProjects: document.querySelectorAll('.project-list-item').length, viewport: { innerHeight, rootHeight: root?.clientHeight, appHeight: app?.clientHeight, screenHeight: screen.height, visibleHeight: visualViewport?.height, visibleTop:visualViewport?.offsetTop }, background: app ? getComputedStyle(app).getPropertyValue('--ion-background-color').trim() : '' };
    const serialized = JSON.stringify(state);
    if (previous !== serialized) { previous = serialized; report({ type: 'ui-state', ...state }); }
  }, 250);
})();

// 只在隔离诊断包调用真实 iOS 插件；服务端是本机虚拟 Responses，不接计费模型。
(async () => {
  const report = event => fetch('http://127.0.0.1:9394/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ time: Date.now(), path: location.pathname, ...event }) }).catch(() => {});
  let before;
  let invoke;
  const providerId = 'native-diagnostic-only';
  try {
    const core = await import('/diagnostic-tauri/core.js');
    invoke = core.invoke;
    // head中的诊断脚本可能先于应用模块执行；等真实UI初始化，不能把未定义配置当作开启。
    const readyUntil = Date.now() + 20000;
    while ((!document.querySelector('ion-app.hydrated') || !window.Ionic?.config) && Date.now() < readyUntil) await new Promise(resolve => setTimeout(resolve, 50));
    if (!document.querySelector('ion-app.hydrated') || !window.Ionic?.config) throw Error('应用初始化未完成，不能核对Ionic配置');
    before = await invoke('plugin:agent|providers', { operation: 'list' });
    const ionicConfig = window.Ionic?.config;
    const keyboardConfig = Object.fromEntries(['inputShims','scrollAssist','scrollPadding','hideCaretOnScroll','inputBlurring'].map(key => [key, typeof ionicConfig?.getBoolean === 'function' ? ionicConfig.getBoolean(key) : ionicConfig?.[key]]));
    if (Object.values(keyboardConfig).some(value => value !== false)) throw Error('Ionic默认键盘补偿未全部关闭');
    const candidates = before.providers.filter(provider => provider.selectionOnly === true && provider.name === '测试时默认提供商');
    const builtin = candidates.length === 1 ? candidates[0] : null;
    // 会话模型选择需要公开默认模型ID；仍严格禁止endpoint／key等私有字段。
    const publicFields = new Set(['defaultModelId','enabled','id','name','selectionOnly']);
    if (!builtin || typeof builtin.id !== 'string' || !builtin.id.trim() || typeof builtin.defaultModelId !== 'string' || !builtin.defaultModelId.trim() || ('enabled' in builtin && builtin.enabled !== true) || Object.keys(builtin).some(key => !publicFields.has(key))) throw Error('内置提供商缺少默认模型ID、只选标记或暴露了私有字段');
    for (const [operation, value] of [['remove', {id:builtin.id}], ['save', {id:builtin.id,name:'禁止覆盖',endpoint:'http://127.0.0.1:9394/v1',apiKey:'fixture-only',model:'fixture-only',reasoningEffort:'low'}]]) {
      let rejected = false;
      try { await invoke('plugin:agent|providers', {operation, value}); } catch { rejected = true; }
      if (!rejected) throw Error('内置默认提供商未拒绝修改或删除');
    }
    await invoke('plugin:agent|providers', { operation: 'save', value: { id: providerId, name: '原生隔离诊断', endpoint: 'http://127.0.0.1:9394/v1', apiKey: 'native-diagnostic-only', model: 'virtual-native-wk', reasoningEffort: 'low' } });
    const events = [];
    const channel = new core.Channel(event => events.push(event));
    await invoke('plugin:agent|respond', { requestId: crypto.randomUUID(), request: { providerId, instructions: '只检查本机虚拟 Responses 流', input: [{ role: 'user', content: '原生流检查' }], tools: [] }, onEvent: channel });
    const until = Date.now() + 4000;
    while (!events.some(event => event.type === 'completed') && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 30));
    const kinds = events.map(event => event.type);
    const success = ['thinking_delta', 'text_delta', 'completed'].every(kind => kinds.includes(kind));
    await report({ type: 'native-agent', success, eventTypes: kinds, existingProviderCount: before.providers.length, builtinSelectionOnly: true, keyboardConfig });
  } catch (error) { await report({ type: 'native-agent', success: false, message: String(error) }); }
  finally {
    if (invoke && before) {
      await invoke('plugin:agent|providers', { operation: 'remove', value: { id: providerId } }).catch(() => {});
      if (before.activeProviderId) await invoke('plugin:agent|providers', { operation: 'select', value: { id: before.activeProviderId } }).catch(() => {});
    }
  }
  // 独立模拟器诊断选择明确的数字回环虚拟配置；生产构建不包含此代码。
  try {
    const value = (await (await fetch('http://127.0.0.1:9394/status')).json()).coverage;
    const url = new URL(value.endpoint);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || value.model !== 'virtual-agent-stream') throw Error('原生场景必须使用本机虚拟服务');
    await invoke('plugin:agent|providers', { operation: 'save', value: { id:'native-ui-coverage',name:'原生交互虚拟提供商',endpoint:value.endpoint,apiKey:value.apiKey,model:value.model,reasoningEffort:'low' } });
    await invoke('plugin:agent|providers', { operation:'select',value:{id:'native-ui-coverage'} });
    window.dispatchEvent(new Event('linghu-providers-changed'));
    await report({type:'native-coverage-ready',success:true});
  } catch(error) { await report({type:'native-coverage-ready',success:false,message:String(error)}); }
  const toolState = n=>({name:n.dataset.tool,status:n.dataset.status,expanded:n.querySelector('.tool-call-toggle')?.getAttribute('aria-expanded')==='true',argumentLength:n.querySelector('[data-tool-arguments]')?.textContent.length??0,hasResult:!!n.querySelector('[data-tool-result]')});
  // 只读布局观测，用于对齐 XCTest AX frame；不记录思考正文、不改命中或等待条件。
  const rectState = node=>{if(!node)return null;const {x,y,width,height}=node.getBoundingClientRect();return{x,y,width,height};};
  const thoughtGeometry = turn=>{const row=turn.closest('.agent-virtual-message'),list=turn.closest('.agent-message-list');return{thinkingButton:rectState(turn.querySelector('.thinking-toggle')),thinkingContent:rectState(turn.querySelector('.thinking-content')),virtualRow:rectState(row),virtualRowLayoutTop:row?.style.top??null,virtualRowTransform:row?getComputedStyle(row).transform:null,virtualRowIndex:row?.dataset.index??null,thread:rectState(turn.closest('.agent-message-thread')),list:rectState(list),listScrollTop:list?.scrollTop??null,listClientHeight:list?.clientHeight??null,listScrollHeight:list?.scrollHeight??null};};
  let previousAgent = '';
  setInterval(() => {
    const panel = [...document.querySelectorAll('.mobile-conversation')].find(n=>!n.closest('.ion-page-hidden'));
    if(!panel)return;
    const user=[...panel.querySelectorAll('.agent-message--user')].at(-1)?.textContent??'';
    if(!/^native-\d+$/.test(user))return;
    const turn=[...panel.querySelectorAll('.agent-message--assistant')].at(-1);
    if(!turn)return;
    const thought=turn.querySelector('.thinking-content'),thinking=turn.querySelector('.thinking-toggle'),style=thought?getComputedStyle(thought):null;
    const composer=panel.querySelector('.chat-input-area')?.getBoundingClientRect(),floating=document.querySelector('.mobile-editor[data-mode="chat"] .mobile-preview')?.getBoundingClientRect();
    const state={type:'native-agent-ui',token:user,mode:panel.closest('.mobile-editor')?.dataset.mode,activity:turn.querySelector('[data-activity]')?.dataset.activity??null,error:panel.querySelector('[role="alert"]')?.textContent??'',thinkingLength:thought?.textContent.length??0,thinkingHeight:thought?.clientHeight??0,thinkingExpanded:thinking?.getAttribute('aria-expanded')==='true',thinkingLabel:thinking?.textContent??'',thinkingMask:style?.maskImage||style?.webkitMaskImage||'',text:turn.querySelector('p')?.textContent??'',stoppable:!!panel.querySelector('.agent-stop-button'),tools:[...turn.querySelectorAll('.tool-call-card')].map(toolState),composerTop:composer?.top,floatingBottom:floating?.bottom};
    state.thinkingGeometry=thoughtGeometry(turn);
    const serialized=JSON.stringify(state);if(serialized!==previousAgent){previousAgent=serialized;report(state);}
  },100);
  let baseline, previous = '', savedTab, hostMismatchSince = 0, keyboardStableSince = 0, keyboardCase = '';
  const visible = selector => [...document.querySelectorAll(selector)].find(node => !node.closest('.ion-page-hidden') && node.getBoundingClientRect().width > 0);
  const geometry = () => {
    const editor = visible('.mobile-editor'), preview = visible('.mobile-preview');
    if (!editor || !preview) return;
    const bounds = preview.getBoundingClientRect(), page = editor.getBoundingClientRect(), navigation = visible('.mobile-editor-navigation')?.getBoundingClientRect();
    return { path:location.pathname,mode:editor.dataset.mode,width:bounds.width,height:bounds.height,pageTop:page.top,pageHeight:page.height,navigationTop:navigation?.top };
  };
  // 在Ionic输入辅助和视口动画之前固定基线，不能把已缩短的页面再次当作正常高度。
  document.addEventListener('focusin', event => {
    if (event.target.closest?.('.mobile-conversation')) baseline = geometry();
  }, true);
  setInterval(() => {
    const app = document.querySelector('.app-layout-portrait');
    if (!app) { savedTab = undefined; return; }
    const tab = document.querySelector('ion-tab-bar');
    if (savedTab && tab !== savedTab) report({ type: 'layout-error', reason: '手机导航期间重建了 TabBar' });
    if (tab) savedTab = tab;
    if (/^\/(home|me)$/.test(location.pathname) && visible('ion-tab-bar')) {
      const bar = tab.getBoundingClientRect();
      const height = document.getElementById('root')?.clientHeight ?? innerHeight;
      if (Math.abs(bar.bottom - height) > 1) report({ type: 'layout-error', reason: '底栏没有贴合完整宿主底部', bottom: bar.bottom, height, innerHeight });
      if (Math.abs(height - screen.height) > 1) {
        if (!hostMismatchSince) hostMismatchSince = Date.now();
        // 保留启动几何原始记录；viewport-fit初始化后的持续缺口才作为布局故障。
        if (Date.now() - hostMismatchSince >= 1500) report({ type: 'layout-error', reason: 'iPhone根容器持续没有填满整屏', height, screenHeight:screen.height, innerHeight });
      } else hostMismatchSince = 0;
    } else hostMismatchSince = 0;
    const editor = visible('.mobile-editor'), preview = visible('.mobile-preview');
    if (!editor || !preview) { baseline = undefined; return; }
    const panel = visible('.mobile-conversation');
    if (editor.dataset.panel === 'expanded' && panel && getComputedStyle(panel).backgroundColor === 'rgba(0, 0, 0, 0)') report({ type:'layout-error', reason:'对话面板背景透明' });
    const bounds = preview.getBoundingClientRect();
    const open = panel?.dataset.keyboard === 'open';
    const page = editor.getBoundingClientRect(),navigation=visible('.mobile-editor-navigation')?.getBoundingClientRect();
    let input = document.activeElement;
    while (input?.shadowRoot?.activeElement) input = input.shadowRoot.activeElement;
    const editing = input?.matches('input,textarea,[contenteditable="true"]');
    if (!open && !editing) baseline = geometry();
    const rect = input?.getBoundingClientRect();
    const viewport = visualViewport;
    const content = editor.closest('ion-content');
    const state = { type: 'keyboard', open, mode: editor.dataset.mode, layoutHeight: innerHeight, rootHeight:document.getElementById('root')?.clientHeight,pageHeight:page.height,pageTop:page.top,navigationTop:navigation?.top,baseline,ionicKeyboardOffset:content?getComputedStyle(content).getPropertyValue('--keyboard-offset').trim():null,visibleHeight: viewport.height, inputVisible: !!rect && rect.top >= viewport.offsetTop - 1 && rect.bottom <= viewport.offsetTop + viewport.height + 1, previewStable: !!baseline && baseline.path === location.pathname && baseline.mode === editor.dataset.mode && Math.abs(baseline.width - bounds.width) < 1 && Math.abs(baseline.height - bounds.height) < 1 && Math.abs(baseline.pageTop-page.top)<1 && Math.abs(baseline.pageHeight-page.height)<1 && Math.abs(baseline.navigationTop-navigation?.top)<1 };
    state.visibleTop = viewport.offsetTop;
    state.documentScroll = document.scrollingElement?.scrollTop;
    // clientHeight在根元素上反映布局视口，不能代替CSS实际使用高度。
    state.host = Object.fromEntries([['html',document.documentElement],['body',document.body],['root',document.getElementById('root')]].map(([key,node]) => {
      const rect=node.getBoundingClientRect(),style=getComputedStyle(node);
      return [key,{top:rect.top,height:rect.height,cssHeight:style.height,maxHeight:style.maxHeight}];
    }));
    const key = location.pathname + '|' + editor.dataset.mode;
    if (keyboardCase !== key || !open || !state.inputVisible || !state.previewStable) { keyboardStableSince = 0; keyboardCase = key; }
    else if (!keyboardStableSince) keyboardStableSince = Date.now();
    // WK自动平移可能晚于第一次可见区事件，必须持续稳定后才允许计入通过。
    state.keyboardSettled = !!keyboardStableSince && Date.now() - keyboardStableSince >= 1200;
    const serialized = JSON.stringify(state);
    if (serialized !== previous) { previous = serialized; report(state); }
  }, 120);
})();
