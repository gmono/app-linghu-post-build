// 仅注入隔离模拟器的只读观察器；不读取输入文本、消息、配置或凭据，不改变事件默认行为。
(() => {
  if (window.__linghuInputEventObserver) return;
  window.__linghuInputEventObserver = true;
  const control = window.__linghuChatControl ?? 'none';
  if (control === 'pseudo-icon') {
    // 无DOM子节点，使用空伪元素mask保留currentColor；严格核对原生44px范围。
    const style = document.createElement('style');
    style.textContent = '.mobile-floating-chat-button::before{content:"";display:block;width:24px;height:24px;background:currentColor;mask:var(--chat-probe-icon) center/contain no-repeat;-webkit-mask:var(--chat-probe-icon) center/contain no-repeat;pointer-events:none}';
    document.head.append(style);
    const apply = () => document.querySelectorAll('.mobile-floating-chat-button ion-icon').forEach(icon => {
      const svg = icon.shadowRoot?.querySelector('svg'); if (!svg) return;
      icon.parentElement.style.setProperty('--chat-probe-icon', 'url("data:image/svg+xml,'+encodeURIComponent(svg.outerHTML)+'")');
      icon.remove();
    });
    setInterval(apply,100);apply();
  }
  if (control === 'background-icon') {
    // AX异常宽高386/98恰为子图标的maxX/maxY；对照无子节点的同图标绘制。
    const apply = () => document.querySelectorAll('.mobile-floating-chat-button ion-icon').forEach(icon => {
      const svg = icon.shadowRoot?.querySelector('svg'); if (!svg) return;
      const button = icon.parentElement;
      Object.assign(button.style,{backgroundImage:'url("data:image/svg+xml,'+encodeURIComponent(svg.outerHTML)+'")',backgroundSize:'24px 24px',backgroundRepeat:'no-repeat',backgroundPosition:'center'});
      icon.remove();
    });
    setInterval(apply,100);apply();
  }
  if (control === 'no-controls') {
    // 唯一变量：移除到隐藏对话框的AX关系；保留按钮、aria-expanded、图标与原生命中断言。
    const apply = () => document.querySelectorAll('.mobile-floating-chat-button[aria-controls]').forEach(button=>button.removeAttribute('aria-controls'));
    new MutationObserver(apply).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-controls']});
    apply();
  }
  if (control === 'css-icon') {
    // 唯一变量：同一图标作为CSS mask绘制，不创建SVG辅助功能子树。
    // 不改变按钮44px尺寸、transform、aria-controls、手势、原生命中或点击断言。
    const apply = () => document.querySelectorAll('.mobile-floating-chat-button ion-icon').forEach(icon => {
      const svg = icon.shadowRoot?.querySelector('svg');
      if (!svg) return;
      const span = document.createElement('span');
      span.setAttribute('aria-hidden','true');
      const uri = 'url("data:image/svg+xml,' + encodeURIComponent(svg.outerHTML) + '")';
      Object.assign(span.style,{display:'block',width:'24px',height:'24px',background:'currentColor',maskImage:uri,webkitMaskImage:uri,maskSize:'contain',webkitMaskSize:'contain',pointerEvents:'none'});
      icon.replaceWith(span);
    });
    setInterval(apply,100);
    apply();
  }
  if (control === 'icon-hidden') {
    // 唯一对照变量：已有文字标签的按钮不再把装饰图标作为单独的AX图像。
    const apply = () => document.querySelectorAll('.mobile-floating-chat-button ion-icon:not([aria-hidden="true"])').forEach(node => node.setAttribute('aria-hidden', 'true'));
    new MutationObserver(apply).observe(document.documentElement, {childList:true,subtree:true});
    apply();
  }
  if (control === 'transform-wrapper') {
    // 只移动变换的归属节点，不更改坐标、绘制尺寸、事件处理或点击位置。
    const apply = () => {
      const button=document.querySelector('.mobile-floating-chat-button');
      if(!button||button.dataset.transformControl)return;
      const wrapper=document.createElement('div');
      wrapper.className='chat-transform-control';
      Object.assign(wrapper.style,{position:'absolute',left:'0px',top:'0px',width:'44px',height:'44px',zIndex:'18',willChange:'transform'});
      button.before(wrapper);wrapper.append(button);button.dataset.transformControl='true';
      const transfer=()=>{const value=button.style.transform;if(value&&value!=='none'){wrapper.style.transform=value;button.style.transform='none';}};
      new MutationObserver(transfer).observe(button,{attributes:true,attributeFilter:['style']});
      transfer();
    };
    new MutationObserver(apply).observe(document.documentElement,{childList:true,subtree:true});apply();
  }
  let sequence = 0;
  const describe = node => node instanceof Element ? {
    tag: node.tagName, id: node.id, class: String(node.className).slice(0, 160),
    label: node.getAttribute('aria-label'), rect: node.getBoundingClientRect().toJSON(),
  } : { tag: node?.nodeName ?? null };
  const active = () => {
    let node = document.activeElement;
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    return describe(node);
  };
  const chatGeometry = () => {
    const button = document.querySelector('.mobile-floating-chat-button');
    if (!button) return null;
    const measure = node => {
      const css = getComputedStyle(node);
      return { ...describe(node), width: css.width, height: css.height, transform: css.transform, overflow: css.overflow, position: css.position, pointerEvents: css.pointerEvents, visibility: css.visibility, role: node.getAttribute('role'), ariaHidden: node.getAttribute('aria-hidden') };
    };
    const r = button.getBoundingClientRect();
    const icon=button.querySelector('ion-icon');
    return { button: measure(button), children: [...button.querySelectorAll('*')].map(measure), shadow: [...(icon?.shadowRoot?.querySelectorAll('*')??[])].map(measure), centerHit: describe(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) };
  };
  const state = () => {
    const root = document.querySelector('.mobile-editor');
    return {
      panel: root?.dataset.panel, mode: root?.dataset.mode, active: active(),
      innerHeight, viewport: { height: visualViewport.height, top: visualViewport.offsetTop, scale: visualViewport.scale },
      documentScroll: document.scrollingElement.scrollTop,
      conversation: describe(document.querySelector('.mobile-conversation')),
      chatGeometry: chatGeometry(),
      input: describe(document.querySelector('ion-textarea textarea') ?? document.querySelector('ion-textarea')?.shadowRoot?.querySelector('textarea')),
    };
  };
  const emit = (kind, details = {}) => window.webkit.messageHandlers.linghuInputEvent.postMessage(JSON.parse(JSON.stringify({
    sequence: ++sequence, time: Date.now(), kind, control, ...details, ...state(),
  })));
  const record = phase => event => {
    const touch = event.changedTouches?.[0];
    const x = event.clientX ?? touch?.clientX, y = event.clientY ?? touch?.clientY;
    emit(event.type, {
      phase, trusted: event.isTrusted, prevented: event.defaultPrevented,
      pointerId: event.pointerId, pointerType: event.pointerType, x, y,
      target: describe(event.target), path: event.composedPath().slice(0, 8).map(describe),
      hit: Number.isFinite(x) && Number.isFinite(y) ? describe(document.elementFromPoint(x, y)) : null,
      related: describe(event.relatedTarget),
    });
  };
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'mousedown', 'mouseup', 'click', 'focusin', 'focusout']) {
    document.addEventListener(type, record('capture'), { capture: true, passive: true });
    document.addEventListener(type, record('bubble'), { passive: true });
  }
  visualViewport.addEventListener('resize', () => emit('viewport-resize'), { passive: true });
  visualViewport.addEventListener('scroll', () => emit('viewport-scroll'), { passive: true });
  new MutationObserver(records => {
    for (const record of records) if (record.target.matches?.('.mobile-editor, .mobile-conversation')) {
      emit('layout-attribute', { attribute: record.attributeName, oldValue: record.oldValue, node: describe(record.target) });
    }
  }).observe(document.documentElement, { attributes: true, subtree: true, attributeOldValue: true, attributeFilter: ['data-panel', 'data-mode', 'data-keyboard'] });
  let previousGeometry = '';
  setInterval(() => { const value=JSON.stringify(chatGeometry());if(value!==previousGeometry){previousGeometry=value;emit('chat-geometry');} },500);
  emit('observer-ready');
})();
