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
  [web evaluateJavaScript:@"JSON.stringify({innerHeight,innerWidth,visibleHeight:visualViewport.height,visibleTop:visualViewport.offsetTop,htmlHeight:document.documentElement.clientHeight,bodyHeight:document.body.clientHeight,rootHeight:document.getElementById('root')?.clientHeight,tab:document.querySelector('ion-tab-bar')?.getBoundingClientRect().toJSON()})" completionHandler:^(id value,NSError *error){entry[@"javascript"]=value?:error.localizedDescription?:@"";[events addObject:entry];save();}];
}
__attribute__((constructor)) static void start(void) {
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC),dispatch_get_main_queue(),^{
    events=[NSMutableArray new];NSMutableArray *views=[NSMutableArray new];
    for(UIScene *scene in UIApplication.sharedApplication.connectedScenes) if([scene isKindOfClass:UIWindowScene.class]) for(UIWindow *window in ((UIWindowScene*)scene).windows) findWebviews(window,views);
    for(WKWebView *web in views){
      sample(web,@"baseline");UIScrollViewContentInsetAdjustmentBehavior old=web.scrollView.contentInsetAdjustmentBehavior;
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC),dispatch_get_main_queue(),^{ web.scrollView.contentInsetAdjustmentBehavior=UIScrollViewContentInsetAdjustmentNever; });
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW,6*NSEC_PER_SEC),dispatch_get_main_queue(),^{sample(web,@"native-insets-never");web.scrollView.contentInsetAdjustmentBehavior=old;});
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW,9*NSEC_PER_SEC),dispatch_get_main_queue(),^{sample(web,@"native-restored");});
    }
  });
}
