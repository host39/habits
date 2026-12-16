// Simulator test entry point. The shipping app calls the same Tauri entry point without the UI check.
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

static void report(NSString *phase, NSString *result) {
    NSString *documents = [NSHomeDirectory() stringByAppendingPathComponent:@"Documents"];
    NSString *path = [documents stringByAppendingPathComponent:phase];
    NSError *error = nil;
    if (![result writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:&error]) {
        NSLog(@"Could not report simulator result: %@", error);
    }
}

static WKWebView *habitsPage(void) {
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:UIWindowScene.class]) continue;
        for (UIWindow *window in ((UIWindowScene *)scene).windows) {
            WKWebView *view = webView(window);
            if (view && !window.hidden) return view;
        }
    }
    return nil;
}

static void check(NSString *phase, int attempts) {
    WKWebView *view = habitsPage();
    if (!view || view.loading || ![view.URL.scheme isEqualToString:@"tauri"] ||
        ![view.URL.host isEqualToString:@"localhost"]) {
        if (!attempts) {
            report(phase, view ? @"Embedded Habits page did not load" : @"No visible Habits WebView");
            return;
        }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, NSEC_PER_SEC / 4), dispatch_get_main_queue(), ^{
            check(phase, attempts - 1);
        });
        return;
    }

    NSString *path = [NSBundle.mainBundle pathForResource:@"scenario" ofType:@"js"];
    NSString *script = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:NULL];
    if (!script) {
        report(phase, @"Missing simulator scenario");
        return;
    }
    report(phase, @"Waiting for the rendered controls");
    [view callAsyncJavaScript:script arguments:@{@"phase": phase} inFrame:nil
               inContentWorld:WKContentWorld.pageWorld completionHandler:^(id result, NSError *error) {
        if (error) report(phase, error.description);
        else report(phase, [result isEqual:@"passed"] ? @"passed" : @"Unexpected scenario result");
    }];
}

int main(void) {
    @autoreleasepool {
        NSString *phase = NSProcessInfo.processInfo.environment[@"HABITS_PHASE"];
        if (![phase isEqual:@"record"] && ![phase isEqual:@"verify"]) return 1;
        report(phase, @"Waiting for the Tauri event loop");
        dispatch_async(dispatch_get_main_queue(), ^{
            report(phase, @"Waiting for the embedded page");
            check(phase, 240);
        });
        start_app();
    }
    return 0;
}
