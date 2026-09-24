#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>

// Declare the public 13.3 selectors for contributors using an older SDK.
// Runtime availability and selector checks below remain mandatory.
@interface WKWebView (PivanPublicInspection)
@property (nonatomic, getter=isInspectable) BOOL inspectable;
@end

// tauri-runtime-wry 2.11.1 WithWebview transfers +1 references for ALL three
// handles (Retained::into_raw; Webview has no Drop). Consume each exactly once.
// Recheck this ownership contract when updating the locked runtime dependency.
// No handle escapes this main-thread callback; no private WebKit API is used.
int pivan_web_inspector(void *view, void *controller, void *window, int requested) {
    WKWebView *webview = (__bridge_transfer WKWebView *)view;
    __attribute__((objc_precise_lifetime)) id ownedController = (__bridge_transfer id)controller;
    __attribute__((objc_precise_lifetime)) id ownedWindow = (__bridge_transfer id)window;
    (void)ownedController;
    (void)ownedWindow;
    if (![NSThread isMainThread] || !webview) return -2;
    if (@available(macOS 13.3, *)) {
        if (![webview respondsToSelector:@selector(setInspectable:)]) return -1;
        if (requested >= 0) webview.inspectable = requested != 0;
        return webview.inspectable ? 1 : 0;
    }
    return -1;
}
