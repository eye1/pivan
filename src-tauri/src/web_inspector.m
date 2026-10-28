#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>

// Declare the public 13.3 selectors for contributors using an older SDK.
// Runtime availability and selector checks below remain mandatory.
@interface WKWebView (PivanPublicInspection)
@property (nonatomic, getter=isInspectable) BOOL inspectable;
@end

// tauri-runtime-wry 2.12.3 WithWebview borrows handles with Retained::as_ptr;
// scoped runtime owners keep them alive until this callback returns. Do not
// consume a +1 reference here. Re-audit when updating the locked runtime.
// No handle escapes this main-thread callback; no private WebKit API is used.
int pivan_web_inspector(void *view, int requested) {
    WKWebView *webview = (__bridge WKWebView *)view;
    if (![NSThread isMainThread] || !webview) return -2;
    if (@available(macOS 13.3, *)) {
        if (![webview respondsToSelector:@selector(setInspectable:)]) return -1;
        if (requested >= 0) webview.inspectable = requested != 0;
        return webview.inspectable ? 1 : 0;
    }
    return -1;
}
