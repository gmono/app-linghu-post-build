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
  [web evaluateJavaScript:@"(()=>{const probe=document.createElement('div');probe.style.cssText='position:absolute;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';document.body.append(probe);const style=getComputedStyle(probe);const safe={top:style.paddingTop,bottom:style.paddingBottom};probe.remove();const tab=document.querySelector('ion-tab-bar'),b=tab?.getBoundingClientRect();return JSON.stringify({ready:document.readyState,url:location.href,meta:[...document.querySelectorAll('meta[name=viewport]')].map(x=>x.content),innerHeight,innerWidth,visibleHeight:visualViewport.height,visibleTop:visualViewport.offsetTop,htmlHeight:document.documentElement.clientHeight,bodyHeight:document.body.clientHeight,rootHeight:document.getElementById('root')?.clientHeight,safe,tab:b?.toJSON(),tabHit:b?!!document.elementFromPoint(b.x+b.width/2,b.y+20)?.closest('ion-tab-bar'):null})})()" completionHandler:^(id value,NSError *error){entry[@"javascript"]=value?:error.localizedDescription?:@"";[events addObject:entry];save();if(completion)completion();}];
}
static void sample(WKWebView *web, NSString *stage) { sampleThen(web,stage,nil); }
static void after(double seconds, dispatch_block_t block) { dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(int64_t)(seconds*NSEC_PER_SEC)),dispatch_get_main_queue(),block); }
static void nativeLayoutControl(WKWebView *web) {
  sampleThen(web,@"layout-baseline",^{
    CGRect original=web.frame, changed=original;changed.size.height+=1;
    web.frame=changed;[web setNeedsLayout];[web layoutIfNeeded];
    after(2,^{sampleThen(web,@"layout-frame-plus-one",^{
      web.frame=original;[web setNeedsLayout];[web layoutIfNeeded];
      after(2,^{sampleThen(web,@"layout-frame-restored",^{
        UIResponder *responder=web;
        while(responder && ![responder isKindOfClass:UIViewController.class])responder=responder.nextResponder;
        UIViewController *controller=(UIViewController *)responder;
        if(!controller){sample(web,@"layout-controller-missing");return;}
        UIEdgeInsets old=controller.additionalSafeAreaInsets, safe=web.safeAreaInsets;
        controller.additionalSafeAreaInsets=UIEdgeInsetsMake(old.top-safe.top,old.left-safe.left,old.bottom-safe.bottom,old.right-safe.right);
        [controller.view setNeedsLayout];[controller.view layoutIfNeeded];
        after(3,^{sampleThen(web,@"layout-controller-safearea-compensated",^{
          [web callAsyncJavaScript:@"const list=await window.__TAURI_INTERNALS__.invoke('plugin:agent|providers',{operation:'list'});return {ok:Array.isArray(list.providers),count:list.providers.length}" arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:^(id value,NSError *error){
            [events addObject:@{@"stage":@"layout-ipc-after-compensation",@"result":value?:error.localizedDescription?:@"无回执"}];save();
            controller.additionalSafeAreaInsets=old;
            [controller.view setNeedsLayout];[controller.view layoutIfNeeded];
            after(3,^{sample(web,@"layout-controller-restored");});
          }];
        });});
      });});
    });});
  });
}
static void htmlViewportControl(WKWebView *web) {
  sampleThen(web,@"html-baseline",^{
    // 使用已授权的Tauri窗口查询取得真实宿主尺寸，不把屏幕尺寸冒充可调整窗口尺寸。
    [web callAsyncJavaScript:@"const invoke=window.__TAURI_INTERNALS__.invoke;const label=window.__TAURI_INTERNALS__.metadata.currentWindow.label;const [size,scale]=await Promise.all([invoke('plugin:window|outer_size',{label}),invoke('plugin:window|scale_factor',{label})]);const height=Math.round(size.height/scale);const m=document.querySelector('meta[name=viewport]');window.__probeViewport=m.content;window.__probeFullViewport=m.content+', height='+height;m.content=window.__probeFullViewport;return {size,scale,height}" arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:^(id value,NSError *error){
      [events addObject:@{@"stage":@"html-host-size-source",@"result":value?:error.localizedDescription?:@"无回执"}];save();
      if(error)return;
      after(3,^{sampleThen(web,@"html-native-height",^{
        after(8,^{sampleThen(web,@"html-native-height-stable",^{
          [web evaluateJavaScript:@"document.querySelector('meta[name=viewport]').content=window.__probeViewport" completionHandler:^(id value,NSError *error){
            after(3,^{sampleThen(web,@"html-original-restored",^{
              [web evaluateJavaScript:@"document.querySelector('meta[name=viewport]').content=window.__probeFullViewport" completionHandler:^(id value,NSError *error){
                after(3,^{sample(web,@"html-native-height-reapplied");});
              }];
            });});
          }];
        });});
      });});
    }];
  });
}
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
        if([NSProcessInfo.processInfo.environment[@"LINGHU_VIEWPORT_PROBE"] isEqualToString:@"layout"]){nativeLayoutControl(web);return;}
        if([NSProcessInfo.processInfo.environment[@"LINGHU_VIEWPORT_PROBE"] isEqualToString:@"html"]){htmlViewportControl(web);return;}
        sampleThen(web,@"baseline-ready",^{
          // 仅隔离诊断副本改变标准HTML声明；保留原WryWebView、IPC和原生安全区。
          [web evaluateJavaScript:@"(()=>{const m=document.querySelector('meta[name=viewport]');window.__probeViewport=m.content;m.content+=', height=device-height';return m.content})()" completionHandler:^(id value,NSError *error){
            after(3,^{sampleThen(web,@"viewport-device-height",^{
              [web evaluateJavaScript:@"(()=>{const m=document.querySelector('meta[name=viewport]');m.content=window.__probeViewport+', height='+screen.height;return m.content})()" completionHandler:^(id value,NSError *error){
                after(3,^{sampleThen(web,@"viewport-numeric-height",^{
                  [web evaluateJavaScript:@"document.querySelector('meta[name=viewport]').content=window.__probeViewport" completionHandler:^(id value,NSError *error){
                    after(3,^{sampleThen(web,@"viewport-restored",^{
                      // Never→Never会被WKScrollView直接忽略，须比较真实状态切换。
                      UIScrollViewContentInsetAdjustmentBehavior old=web.scrollView.contentInsetAdjustmentBehavior;
                      web.scrollView.contentInsetAdjustmentBehavior=UIScrollViewContentInsetAdjustmentAlways;
                      after(3,^{sampleThen(web,@"inset-adjustment-always",^{
                        web.scrollView.contentInsetAdjustmentBehavior=UIScrollViewContentInsetAdjustmentNever;
                        [web setNeedsLayout];[web layoutIfNeeded];
                        after(3,^{sampleThen(web,@"inset-adjustment-never-after-toggle",^{
                          web.scrollView.contentInsetAdjustmentBehavior=old;
                        });});
                      });});
                    });});
                  }];
                });});
              }];
            });});
          }];
        });
      });
    }
  });
}
