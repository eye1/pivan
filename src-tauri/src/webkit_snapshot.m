#import <AppKit/AppKit.h>
#import <ImageIO/ImageIO.h>
#import <WebKit/WebKit.h>

// SnapshotRect matches the Rust repr(C) struct. Coordinates are CSS pixels /
// view points relative to the upper-left corner of the viewport.
typedef struct { double x, y, width, height; } SnapshotRect;
typedef void (*SnapshotCompletion)(void *, const void *, size_t, size_t, size_t, const char *);
typedef void (*SnapshotDispose)(void *);

@interface PivanSnapshotReply : NSObject {
@public
    void *context;
    SnapshotCompletion complete;
    SnapshotDispose dispose;
}
@property(nonatomic, strong) WKWebView *view;
@end

@implementation PivanSnapshotReply
- (void)dealloc { dispose(context); }
@end

static void refuse(PivanSnapshotReply *reply, NSString *reason) {
    reply->complete(reply->context, NULL, 0, 0, 0, reason.UTF8String);
}

// Convert the native raster's colour space, not its geometry. All drawing and
// PNG compression happens away from AppKit's main thread.
static void encodePNG(PivanSnapshotReply *reply, CGImageRef raster, size_t width, size_t height) {
    CGColorSpaceRef sRGB = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef bitmap = sRGB ? CGBitmapContextCreate(NULL, width, height, 8, 0, sRGB,
                                                      (CGBitmapInfo)kCGImageAlphaPremultipliedLast) : NULL;
    if (sRGB) CGColorSpaceRelease(sRGB);
    if (!bitmap) {
        refuse(reply, @"native-snapshot: cannot create sRGB raster");
        return;
    }
    CGContextSetInterpolationQuality(bitmap, kCGInterpolationNone);
    CGContextSetBlendMode(bitmap, kCGBlendModeCopy);
    CGContextDrawImage(bitmap, CGRectMake(0, 0, width, height), raster);
    CGImageRef image = CGBitmapContextCreateImage(bitmap);
    CGContextRelease(bitmap);

    NSMutableData *png = [NSMutableData data];
    CGImageDestinationRef encoder = image ? CGImageDestinationCreateWithData(
        (__bridge CFMutableDataRef)png, CFSTR("public.png"), 1, NULL) : NULL;
    if (encoder) CGImageDestinationAddImage(encoder, image, NULL);
    BOOL encoded = encoder && CGImageDestinationFinalize(encoder);
    if (encoder) CFRelease(encoder);
    if (image) CGImageRelease(image);
    if (!encoded || !png.length) {
        refuse(reply, @"native-snapshot: PNG encoding failed");
        return;
    }
    reply->complete(reply->context, png.bytes, png.length, width, height, NULL);
}

void pivan_webkit_snapshot(void *handle, const SnapshotRect *crop, double scale,
                           double timeoutSeconds, void *context, SnapshotCompletion complete,
                           SnapshotDispose dispose) {
    PivanSnapshotReply *reply = [PivanSnapshotReply new];
    reply->context = context;
    reply->complete = complete;
    reply->dispose = dispose;
    WKWebView *view = (__bridge WKWebView *)handle;
    if (![view isKindOfClass:[WKWebView class]] || !view.window || CGRectIsEmpty(view.bounds)) {
        refuse(reply, @"native-snapshot: main WebView bounds unavailable");
        return;
    }
    if (@available(macOS 10.15, *)) {
        CGRect bounds = view.bounds;
        CGRect rect = bounds;
        if (crop) {
            CGRect requested = CGRectMake(crop->x, crop->y, crop->width, crop->height);
            if (!CGRectContainsRect((CGRect){CGPointZero, bounds.size}, requested)) {
                refuse(reply, @"native-snapshot: capture rect is outside the viewport");
                return;
            }
            // WebKit's snapshot rect is quantized to view points. Enclose the
            // selector without clipping any edge; never capture outside bounds.
            rect = CGRectOffset(CGRectIntegral(requested), bounds.origin.x, bounds.origin.y);
            if (!CGRectContainsRect(bounds, rect)) {
                refuse(reply, @"native-snapshot: aligned capture rect is outside the viewport");
                return;
            }
        }
        CGFloat backingScale = view.window.backingScaleFactor;
        if (!isfinite(backingScale) || backingScale <= 0) {
            refuse(reply, @"native-snapshot: display scale unavailable");
            return;
        }
        size_t expectedWidth = (size_t)round(CGRectGetWidth(rect) * scale);
        size_t expectedHeight = (size_t)round(CGRectGetHeight(rect) * scale);
        WKSnapshotConfiguration *config = [WKSnapshotConfiguration new];
        config.rect = rect;
        config.snapshotWidth = @(CGRectGetWidth(rect) * scale / backingScale);
        config.afterScreenUpdates = YES;

        reply.view = view;
        // A missing callback must not create an unbounded view/closure cycle.
        __weak PivanSnapshotReply *pending = reply;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(timeoutSeconds * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{ pending.view = nil; });
        [view takeSnapshotWithConfiguration:config completionHandler:^(NSImage *image, NSError *error) {
            if (!reply.view) return;
            reply.view = nil;
            if (error || !image) {
                refuse(reply, error ? [@"native-snapshot: WebKit: " stringByAppendingString:error.localizedDescription]
                                    : @"native-snapshot: WebKit returned no image");
                return;
            }
            NSImageRep *rep = image.representations.firstObject;
            CGImageRef raster = [rep CGImageForProposedRect:NULL context:nil hints:nil];
            if (!raster || !CGImageGetWidth(raster) || !CGImageGetHeight(raster)) {
                refuse(reply, @"native-snapshot: WebKit returned no raster");
                return;
            }
            size_t width = CGImageGetWidth(raster);
            size_t height = CGImageGetHeight(raster);
            if (width != expectedWidth || height != expectedHeight) {
                refuse(reply, [NSString stringWithFormat:
                    @"native-snapshot: WebKit returned %zux%zu, expected %zux%zu (no resampling)",
                    width, height, expectedWidth, expectedHeight]);
                return;
            }
            CGImageRetain(raster);
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
                @autoreleasepool { encodePNG(reply, raster, width, height); }
                CGImageRelease(raster);
            });
        }];
    } else {
        refuse(reply, @"native-snapshot: requires macOS 10.15 or newer");
    }
}
