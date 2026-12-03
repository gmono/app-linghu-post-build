// 独立模拟器诊断注入库；不修改应用、签名原件或Apple生成工程。
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
static NSMutableArray *events;
static NSDictionary *rect(CGRect r) { return @{ @"x":@(r.origin.x), @"y":@(r.origin.y), @"width":@(r.size.width), @"height":@(r.size.height) }; }
static NSDictionary *insets(UIEdgeInsets v) { return @{ @"top":@(v.top), @"left":@(v.left), @"bottom":@(v.bottom), @"right":@(v.right) }; }
static void save(void) {
  NSString *dir=NSSearchPathForDirectoriesInDomains(NSDocumentDirectory,NSUserDomainMask,YES).firstObject;
  NSData *data=[NSJSONSerialization dataWithJSONObject:events options:NSJSONWritingPrettyPrinted error:nil];
  [data writeToFile:[dir stringByAppendingPathComponent:@"native-viewport-probe.json"] atomically:YES];
}
static void findWebviews(UIView *view, NSMutableArray *found) { if ([view isKindOfClass:WKWebView.class]) [found addObject:view]; for(UIView *child in view.subviews) findWebviews(child,found); }
static void sample(WKWebView *web, NSString *stage) {
  UIScrollView *s=web.scrollView;
  NSMutableDictionary *entry=[@{ @"stage":stage, @"time":@([NSDate date].timeIntervalSince1970), @"window":rect(web.window.bounds), @"webviewFrame":rect(web.frame), @"webviewBounds":rect(web.bounds), @"safeArea":insets(web.safeAreaInsets), @"scrollFrame":rect(s.frame), @"contentInset":insets(s.contentInset), @"adjustedContentInset":insets(s.adjustedContentInset), @"insetAdjustment":@(s.contentInsetAdjustmentBehavior), @"contentWidth":@(s.contentSize.width), @"contentHeight":@(s.contentSize.height), @"offsetX":@(s.contentOffset.x), @"offsetY":@(s.contentOffset.y) } mutableCopy];
  NSMutableDictionary *viewport=[NSMutableDictionary new];
  for(NSString *key in @[@"minimumViewportInset",@"maximumViewportInset",@"_obscuredInsets",@"_unobscuredSafeAreaInsets",@"_minimumUnobscuredSize",@"_maximumUnobscuredSize"]){@try{viewport[key]=[[web valueForKey:key] description]?:@"nil";}@catch(NSException *e){viewport[key]=@"unavailable";}}
  entry[@"viewportProperties"]=viewport;
  [web evaluateJavaScript:@"JSON.stringify({ready:document.readyState,url:location.href,meta:[...document.querySelectorAll('meta[name=viewport]')].map(x=>x.content),innerHeight,innerWidth,visibleHeight:visualViewport.height,visibleTop:visualViewport.offsetTop,htmlHeight:document.documentElement.clientHeight,bodyHeight:document.body.clientHeight,rootHeight:document.getElementById('root')?.clientHeight,tab:document.querySelector('ion-tab-bar')?.getBoundingClientRect().toJSON()})" completionHandler:^(id value,NSError *error){entry[@"javascript"]=value?:error.localizedDescription?:@"";[events addObject:entry];save();}];
}
static void after(double seconds, dispatch_block_t block) { dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(seconds*NSEC_PER_SEC)),dispatch_get_main_queue(),block); }
static void ready(WKWebView *web, int attempt, dispatch_block_t block) {
  [web evaluateJavaScript:@"document.readyState==='complete'&&!!document.querySelector('ion-tab-bar')" completionHandler:^(id value,NSError *error){
    if([value boolValue]) after(2,block);
    else if(attempt<60) after(.5,^{ready(web,attempt+1,block);});
    else sample(web,@"ready-timeout");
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
        after(6,^{[web reload];ready(web,0,^{
          sample(web,@"native-insets-never-reloaded");web.scrollView.contentInsetAdjustmentBehavior=old;
          after(2,^{sample(web,@"native-restored-ready");});
          // 仅隔离诊断使用公开API作视口边界对照；不改变应用源码。
          after(4,^{
            SEL setter=NSSelectorFromString(@"setMinimumViewportInset:maximumViewportInset:");
            if([web respondsToSelector:setter]){
              NSMethodSignature *signature=[web methodSignatureForSelector:setter];NSInvocation *call=[NSInvocation invocationWithMethodSignature:signature];call.target=web;call.selector=setter;
              UIEdgeInsets zero=UIEdgeInsetsZero;[call setArgument:&zero atIndex:2];[call setArgument:&zero atIndex:3];[call invoke];
              after(2,^{sample(web,@"viewport-insets-zero");});
            }else sample(web,@"viewport-insets-api-unavailable");
          });
        });});
      });
    }
  });
}
