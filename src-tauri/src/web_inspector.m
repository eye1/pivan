#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>

@interface WKWebView (PivanPublicInspection)
@property (nonatomic, getter=isInspectable) BOOL inspectable;
@end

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
