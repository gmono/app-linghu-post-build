// 独立模拟器诊断注入库；不修改应用、签名原件或Apple生成工程。
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
// 仅隔离诊断的控制视图：比较UIKit安全区对WebKit内容视口的影响。
@interface ZeroSafeAreaControl : WKWebView
@end
@implementation ZeroSafeAreaControl
- (UIEdgeInsets)safeAreaInsets { return UIEdgeInsetsZero; }
@end
static NSMutableArray *events;
static NSDictionary *rect(CGRect r) { return @{ @"x":@(r.origin.x), @"y":@(r.origin.y), @"width":@(r.size.width), @"height":@(r.size.height) }; }
static NSDictionary *insets(UIEdgeInsets v) { return @{ @"top":@(v.top), @"left":@(v.left), @"bottom":@(v.bottom), @"right":@(v.right) }; }
static void save(void) {
  NSString *dir=NSSearchPathForDirectoriesInDomains(NSDocumentDirectory,NSUserDomainMask,YES).firstObject;
  NSData *data=[NSJSONSerialization dataWithJSONObject:events options:NSJSONWritingPrettyPrinted error:nil];
  [data writeToFile:[dir stringByAppendingPathComponent:@"native-viewport-probe.json"] atomically:YES];
}
static void findWebviews(UIView *view, NSMutableArray *found) { if ([view isKindOfClass:WKWebView.class]) [found addObject:view]; for(UIView *child in view.subviews) findWebviews(child,found); }
static NSDictionary *tree(UIView *view,int depth) { NSMutableArray *children=[NSMutableArray new];if(depth<5)for(UIView *child in view.subviews)[children addObject:tree(child,depth+1)];return @{@"class":NSStringFromClass(view.class),@"frame":rect(view.frame),@"bounds":rect(view.bounds),@"children":children}; }
static void sampleThen(WKWebView *web, NSString *stage, dispatch_block_t completion) {
  UIScrollView *s=web.scrollView;
  NSMutableDictionary *entry=[@{ @"stage":stage, @"time":@([NSDate date].timeIntervalSince1970), @"window":rect(web.window.bounds), @"webviewFrame":rect(web.frame), @"webviewBounds":rect(web.bounds), @"safeArea":insets(web.safeAreaInsets), @"scrollFrame":rect(s.frame), @"contentInset":insets(s.contentInset), @"adjustedContentInset":insets(s.adjustedContentInset), @"insetAdjustment":@(s.contentInsetAdjustmentBehavior), @"contentWidth":@(s.contentSize.width), @"contentHeight":@(s.contentSize.height), @"offsetX":@(s.contentOffset.x), @"offsetY":@(s.contentOffset.y) } mutableCopy];
  NSMutableDictionary *viewport=[NSMutableDictionary new];
  for(NSString *key in @[@"minimumViewportInset",@"maximumViewportInset",@"_obscuredInsets",@"_unobscuredSafeAreaInsets",@"_minimumUnobscuredSize",@"_maximumUnobscuredSize"]){@try{viewport[key]=[[web valueForKey:key] description]?:@"nil";}@catch(NSException *e){viewport[key]=@"unavailable";}}
  entry[@"viewportProperties"]=viewport;
  entry[@"nativeTree"]=tree(web,0);
  [web evaluateJavaScript:@"JSON.stringify({ready:document.readyState,url:location.href,meta:[...document.querySelectorAll('meta[name=viewport]')].map(x=>x.content),innerHeight,innerWidth,visibleHeight:visualViewport.height,visibleTop:visualViewport.offsetTop,htmlHeight:document.documentElement.clientHeight,bodyHeight:document.body.clientHeight,rootHeight:document.getElementById('root')?.clientHeight,tab:document.querySelector('ion-tab-bar')?.getBoundingClientRect().toJSON()})" completionHandler:^(id value,NSError *error){entry[@"javascript"]=value?:error.localizedDescription?:@"";[events addObject:entry];save();if(completion)completion();}];
}
static void sample(WKWebView *web, NSString *stage) { sampleThen(web,stage,nil); }
static void after(double seconds, dispatch_block_t block) { dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(seconds*NSEC_PER_SEC)),dispatch_get_main_queue(),block); }
static void ready(WKWebView *web, int attempt, dispatch_block_t block) {
  [web evaluateJavaScript:@"document.readyState==='complete'&&!!document.querySelector('ion-tab-bar')" completionHandler:^(id value,NSError *error){
    if([value boolValue]) after(2,block);
    else if(attempt<60) after(.5,^{ready(web,attempt+1,block);});
    else sample(web,@"ready-timeout");
  }];
}
static void controlReady(WKWebView *web, NSString *stage, int attempt) {
  [web evaluateJavaScript:@"document.readyState==='complete'&&document.body.textContent.includes('viewport control')" completionHandler:^(id value,NSError *error){
    if([value boolValue]) after(2,^{sampleThen(web,stage,^{[web removeFromSuperview];});});
    else if(attempt<60) after(.5,^{controlReady(web,stage,attempt+1);});
    else sampleThen(web,@"plain-webview-control-timeout",^{[web removeFromSuperview];});
  }];
}
__attribute__((constructor)) static void start(void) {
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC),dispatch_get_main_queue(),^{
    events=[NSMutableArray new];NSMutableArray *views=[NSMutableArray new];
    for(UIScene *scene in UIApplication.sharedApplication.connectedScenes) if([scene isKindOfClass:UIWindowScene.class]) for(UIWindow *window in ((UIWindowScene*)scene).windows) findWebviews(window,views);
    for(WKWebView *web in views){
      ready(web,0,^{
        sample(web,@"baseline-ready");UIScrollViewContentInsetAdjustmentBehavior old=web.scrollView.contentInsetAdjustmentBehavior;
        after(2,^{web.scrollView.contentInsetAdjustmentBehavior=UIScrollViewContentInsetAdjustmentNever;});
        after(4,^{sample(web,@"native-insets-never-ready");});
        after(6,^{
          web.scrollView.contentInsetAdjustmentBehavior=old;sample(web,@"native-restored-ready");
          // 与相同原生父视图中的最小WKWebView比较，区分宿主约束和产品文档。
          WKWebView *control=[[WKWebView alloc] initWithFrame:web.frame configuration:[WKWebViewConfiguration new]];
          [web.superview addSubview:control];
          [control loadHTMLString:@"<!doctype html><html><head><meta name='viewport' content='width=device-width, initial-scale=1, viewport-fit=cover'><style>html,body{margin:0;width:100%;height:100%;background:white}</style></head><body>viewport control</body></html>" baseURL:nil];
          // 必须等加载完成与JS采样回执，再移除控制视图；提前移除会让采样失效。
          controlReady(control,@"plain-webview-control-ready",0);
          after(6,^{
            WKWebView *zero=[[ZeroSafeAreaControl alloc] initWithFrame:web.frame configuration:[WKWebViewConfiguration new]];
            [web.superview addSubview:zero];
            [zero loadHTMLString:@"<!doctype html><html><head><meta name='viewport' content='width=device-width, initial-scale=1, viewport-fit=cover'><style>html,body{margin:0;width:100%;height:100%;background:white}</style></head><body>viewport control</body></html>" baseURL:nil];
            controlReady(zero,@"zero-safearea-control-ready",0);
          });
        });
      });
    }
  });
}
