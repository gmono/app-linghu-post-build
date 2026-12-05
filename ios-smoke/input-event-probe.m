// 复用keyboard-layout-probe的独立DYLD观察方式；不进入正式包，不修改产品行为。
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

static NSDictionary *box(CGRect r) { return @{ @"x":@(r.origin.x), @"y":@(r.origin.y), @"width":@(r.size.width), @"height":@(r.size.height) }; }
static void findViews(UIView *view, NSMutableArray *found) {
  if ([view isKindOfClass:WKWebView.class]) [found addObject:view];
  for (UIView *child in view.subviews) findViews(child, found);
}
@interface InputEventProbe : NSObject <WKScriptMessageHandler>
@property(nonatomic,strong) NSFileHandle *output;
@property(nonatomic,weak) WKWebView *web;
@end
@implementation InputEventProbe
- (void)write:(NSDictionary *)event {
  NSData *json=[NSJSONSerialization dataWithJSONObject:event options:0 error:nil];
  if(json){[self.output writeData:json];[self.output writeData:[@"\n" dataUsingEncoding:NSUTF8StringEncoding]];[self.output synchronizeFile];}
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
  if(![message.body isKindOfClass:NSDictionary.class])return;
  UIScreen *screen=self.web.window.windowScene.screen?:UIScreen.mainScreen;
  [self write:@{@"nativeTime":@([NSDate date].timeIntervalSince1970),@"window":box(self.web.window.bounds),@"windowAccessibility":box(self.web.window.accessibilityFrame),@"webview":box(self.web.frame),@"webviewAccessibility":box(self.web.accessibilityFrame),@"screen":@{@"bounds":box(screen.bounds),@"nativeBounds":box(screen.nativeBounds),@"scale":@(screen.scale),@"nativeScale":@(screen.nativeScale)},@"contentOffset":@{@"x":@(self.web.scrollView.contentOffset.x),@"y":@(self.web.scrollView.contentOffset.y)},@"event":message.body}];
}
@end
static InputEventProbe *probe;
static void prepare(WKWebView *web,int attempt) {
  [web evaluateJavaScript:@"document.readyState==='complete'&&!!document.querySelector('ion-tab-bar')" completionHandler:^(id value,NSError *error){
    if(![value boolValue]){
      if(attempt<150)dispatch_after(dispatch_time(DISPATCH_TIME_NOW,200*NSEC_PER_MSEC),dispatch_get_main_queue(),^{prepare(web,attempt+1);});
      else [probe write:@{@"error":@"页面未就绪"}];
      return;
    }
    NSString *path=[NSBundle.mainBundle pathForResource:@"input-event-observer" ofType:@"js"];
    NSString *script=[NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil];
    if(!script){[probe write:@{@"error":@"缺少独立观察脚本"}];return;}
    [web.configuration.userContentController addScriptMessageHandler:probe name:@"linghuInputEvent"];
    [web evaluateJavaScript:script completionHandler:^(id result,NSError *jsError){if(jsError)[probe write:@{@"error":jsError.localizedDescription}];}];
  }];
}
__attribute__((constructor)) static void start(void) {
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW,2*NSEC_PER_SEC),dispatch_get_main_queue(),^{
    probe=[InputEventProbe new];
    NSString *dir=NSSearchPathForDirectoriesInDomains(NSDocumentDirectory,NSUserDomainMask,YES).firstObject;
    NSString *path=[dir stringByAppendingPathComponent:@"input-events.jsonl"];
    [NSFileManager.defaultManager createFileAtPath:path contents:nil attributes:nil];
    probe.output=[NSFileHandle fileHandleForWritingAtPath:path];
    NSMutableArray *views=[NSMutableArray new];
    for(UIScene *scene in UIApplication.sharedApplication.connectedScenes)if([scene isKindOfClass:UIWindowScene.class])for(UIWindow *window in ((UIWindowScene*)scene).windows)findViews(window,views);
    if(views.count){probe.web=views.firstObject;prepare(views.firstObject,0);}
    else [probe write:@{@"error":@"未找到真实WebView"}];
  });
}
