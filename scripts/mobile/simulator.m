// Simulator test entry point. The shipping app calls the same Tauri entry point without the observer.
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

extern void start_app(void);

static WKWebView *webView(UIView *view) {
    if ([view isKindOfClass:WKWebView.class]) return (WKWebView *)view;
    for (UIView *child in view.subviews) {
        WKWebView *found = webView(child);
        if (found) return found;
    }
    return nil;
}

static void finish(NSString *phase, NSString *result) {
    NSString *path = [NSTemporaryDirectory() stringByAppendingPathComponent:phase];
    NSError *error = nil;
    if (![result writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:&error]) {
        NSLog(@"Could not report simulator result: %@", error);
    }
}

static void check(UIWindow *window, NSString *phase, int attempts) {
    WKWebView *view = webView(window);
    if (!view || view.loading || ![view.URL.scheme isEqualToString:@"tauri"] ||
        ![view.URL.host isEqualToString:@"localhost"]) {
        if (!attempts) return finish(phase, @"Embedded Habits page did not load");
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC / 4), dispatch_get_main_queue(), ^{
            check(window, phase, attempts - 1);
        });
        return;
    }

    NSString *path = [NSBundle.mainBundle pathForResource:@"scenario" ofType:@"js"];
    NSString *script = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:NULL];
    if (!script) return finish(phase, @"Missing simulator scenario");
    [view callAsyncJavaScript:script arguments:@{@"phase": phase} inFrame:nil
               inContentWorld:WKContentWorld.pageWorld completionHandler:^(id result, NSError *error) {
        if (error) finish(phase, error.description);
        else finish(phase, [result isEqual:@"passed"] ? @"passed" : @"Unexpected scenario result");
    }];
}

int main(void) {
    @autoreleasepool {
        NSString *phase = NSProcessInfo.processInfo.environment[@"HABITS_PHASE"];
        if (![phase isEqual:@"record"] && ![phase isEqual:@"verify"]) return 1;
        __block id observer;
        NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
        observer = [center addObserverForName:UIWindowDidBecomeKeyNotification object:nil
                                       queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *event) {
            [NSNotificationCenter.defaultCenter removeObserver:observer];
            observer = nil;
            check(event.object, phase, 240);
        }];
        start_app();
    }
    return 0;
}
