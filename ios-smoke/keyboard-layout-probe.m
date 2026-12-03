// 仅隔离的模拟器诊断副本使用；不进入正式程序，不改Apple工程或原生输入策略。
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

static NSMutableArray *samples;
static NSString *probeCase;
static NSDictionary *box(CGRect r) { return @{ @"x":@(r.origin.x), @"y":@(r.origin.y), @"width":@(r.size.width), @"height":@(r.size.height) }; }
static void findViews(UIView *view, NSMutableArray *found) {
  if ([view isKindOfClass:WKWebView.class]) [found addObject:view];
  for (UIView *child in view.subviews) findViews(child,found);
}
static void saveSample(NSDictionary *sample) {
  [samples addObject:sample];
  NSString *directory=NSSearchPathForDirectoriesInDomains(NSDocumentDirectory,NSUserDomainMask,YES).firstObject;
  NSData *data=[NSJSONSerialization dataWithJSONObject:samples options:NSJSONWritingPrettyPrinted error:nil];
  [data writeToFile:[directory stringByAppendingPathComponent:[@"keyboard-layout-" stringByAppendingFormat:@"%@.json",probeCase]] atomically:YES];
}
static void inspect(WKWebView *web) {
  UIScrollView *scroll=web.scrollView;
  NSMutableDictionary *sample=[@{@"case":probeCase,@"time":@([NSDate date].timeIntervalSince1970),@"window":box(web.window.bounds),@"webview":box(web.frame),@"contentSize":@{@"width":@(scroll.contentSize.width),@"height":@(scroll.contentSize.height)},@"contentOffset":@{@"x":@(scroll.contentOffset.x),@"y":@(scroll.contentOffset.y)}} mutableCopy];
  [web evaluateJavaScript:@"(()=>{const measure=n=>{if(!n)return null;const s=getComputedStyle(n);return {rect:n.getBoundingClientRect().toJSON(),height:s.height,transform:s.transform,position:s.position,scrollHeight:n.scrollHeight,clientHeight:n.clientHeight}};let input=document.activeElement;while(input?.shadowRoot?.activeElement)input=input.shadowRoot.activeElement;return JSON.stringify({path:location.pathname,innerHeight,viewport:{height:visualViewport.height,top:visualViewport.offsetTop},documentScroll:document.scrollingElement.scrollTop,html:measure(document.documentElement),body:measure(document.body),root:measure(document.getElementById('root')),page:measure(document.querySelector('.mobile-editor')),navigation:measure(document.querySelector('.mobile-editor-navigation')),preview:measure(document.querySelector('.mobile-preview')),panel:measure(document.querySelector('.mobile-conversation')),input:measure(input),applied:document.getElementById('keyboard-layout-control')?.textContent,focusControl:window.__keyboardProbeFocusControl})})()" completionHandler:^(id value,NSError *error){
    sample[@"javascript"]=value?:error.localizedDescription?:@"无回执";
    saveSample(sample);
  }];
}
static void prepare(WKWebView *web, int attempt) {
  [web evaluateJavaScript:@"document.readyState==='complete'&&!!document.querySelector('ion-tab-bar')" completionHandler:^(id value,NSError *error){
    if (![value boolValue]) {
      if(attempt<100)dispatch_after(dispatch_time(DISPATCH_TIME_NOW,300*NSEC_PER_MSEC),dispatch_get_main_queue(),^{prepare(web,attempt+1);});
      else saveSample(@{@"case":probeCase,@"error":@"页面未就绪"});
      return;
    }
    // 单一假设：Ionic的body transform使固定root以body为包含块，跟随文档滚动。
    // 候选仅移除该transform，并显式继承body完整高度，避免改回键盘后布局视口高度。
    NSString *css=[probeCase isEqualToString:@"fixed-root"]?@"body { transform: none !important; } #root { height: inherit !important; }":@"";
    NSData *encoded=[NSJSONSerialization dataWithJSONObject:@[css] options:0 error:nil];
    NSString *array=[[NSString alloc]initWithData:encoded encoding:NSUTF8StringEncoding];
    NSString *script=[NSString stringWithFormat:@"(()=>{const s=document.createElement('style');s.id='keyboard-layout-control';s.textContent=(%@)[0];document.head.append(s);return s.textContent})()",array];
    // 单独比较标准FocusOptions.preventScroll；只处理首次点入可编辑输入，不移动节点、页面或焦点目标。
    if([probeCase isEqualToString:@"focus-no-scroll"])script=@"(()=>{window.__keyboardProbeFocusControl={count:0};document.addEventListener('pointerdown',event=>{const input=event.composedPath().find(node=>node instanceof HTMLTextAreaElement||node instanceof HTMLInputElement&&['text','search','email','url','tel','password','number'].includes(node.type));let active=document.activeElement;while(active?.shadowRoot?.activeElement)active=active.shadowRoot.activeElement;if(!input||input===active||input.disabled||input.readOnly||event.button!==0||!event.isPrimary||!event.cancelable)return;event.preventDefault();input.focus({preventScroll:true});window.__keyboardProbeFocusControl.count++;},true);return '首次点击原输入时同步focus({preventScroll:true})，保留同一真实输入和系统键盘';})()";
    [web evaluateJavaScript:script completionHandler:^(id value,NSError *error){
      saveSample(@{@"case":probeCase,@"stage":@"control-applied",@"result":value?:error.localizedDescription?:@"无回执"});
      inspect(web);
      [NSTimer scheduledTimerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *timer){inspect(web);}];
    }];
  }];
}
__attribute__((constructor)) static void start(void) {
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW,2*NSEC_PER_SEC),dispatch_get_main_queue(),^{
    probeCase=NSProcessInfo.processInfo.environment[@"LINGHU_KEYBOARD_CASE"];
    if(![@[@"baseline",@"fixed-root",@"focus-no-scroll"] containsObject:probeCase])return;
    samples=[NSMutableArray new];
    NSMutableArray *views=[NSMutableArray new];
    for(UIScene *scene in UIApplication.sharedApplication.connectedScenes)if([scene isKindOfClass:UIWindowScene.class])for(UIWindow *window in ((UIWindowScene*)scene).windows)findViews(window,views);
    if(views.count)prepare(views.firstObject,0);
    else saveSample(@{@"case":probeCase,@"error":@"未找到真实WebView"});
  });
}
