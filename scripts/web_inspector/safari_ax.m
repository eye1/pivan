// Public, opt-in AX effects only. No Apple events, Inspector transport or TCC prompts.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <libproc.h>
#import <sys/proc_info.h>
#import <sys/resource.h>
#import <unistd.h>

static NSDictionary *failure(NSString *code) { return @{ @"error": code }; }
static id attribute(AXUIElementRef element, CFStringRef key) {
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(element, key, &value) != kAXErrorSuccess) return nil;
    return CFBridgingRelease(value);
}
static NSArray *children(AXUIElementRef element) {
    id value = attribute(element, kAXChildrenAttribute);
    return [value isKindOfClass:NSArray.class] ? value : @[];
}
static NSString *string(id value) { return [value isKindOfClass:NSString.class] ? value : @""; }
static NSDictionary *identity(pid_t pid) {
    struct proc_bsdinfo info = {0};
    NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    if (!app || proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) != sizeof(info))
        return failure(@"process-unavailable");
    struct rusage_info_v0 usage = {0};
    if (proc_pid_rusage(pid, RUSAGE_INFO_V0, (rusage_info_t *)&usage) != 0 ||
        !usage.ri_proc_start_abstime || usage.ri_proc_exit_abstime)
        return failure(@"process-identity-unavailable");
    NSString *birth = [NSString stringWithFormat:@"%llu:%llu", info.pbi_start_tvsec, info.pbi_start_tvusec];
    NSString *processIdentity = [NSString stringWithFormat:@"%d:%llu", pid, usage.ri_proc_start_abstime];
    NSBundle *bundle = [NSBundle bundleWithURL:app.bundleURL];
    return @{ @"pid": @(pid), @"birth": birth, @"processIdentity": processIdentity,
              @"bundle": app.bundleIdentifier ?: @"",
              @"name": app.localizedName ?: @"", @"executable": app.executableURL.path ?: @"",
              @"version": [bundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"] ?: @"",
              @"build": [bundle objectForInfoDictionaryKey:@"CFBundleVersion"] ?: @"" };
}
static BOOL validIdentity(NSDictionary *request) {
    NSDictionary *current = identity([request[@"pid"] intValue]);
    return !current[@"error"] && [current[@"birth"] isEqual:request[@"birth"]]
        && [current[@"processIdentity"] isEqual:request[@"processIdentity"]]
        && [current[@"bundle"] isEqual:request[@"bundle"]]
        && [current[@"executable"] isEqual:request[@"executable"]];
}
static NSDictionary *nodeFields(AXUIElementRef element) {
    NSMutableDictionary *node = [NSMutableDictionary dictionary];
    for (NSString *key in @[@"AXRole", @"AXSubrole", @"AXTitle", @"AXDescription", @"AXIdentifier",
                            @"AXValue", @"AXEnabled", @"AXSelected"]) {
        id value = attribute(element, (__bridge CFStringRef)key);
        if ([value isKindOfClass:NSString.class] && [value length] <= 2048) node[key] = value;
        else if ([value isKindOfClass:NSNumber.class]) node[key] = value;
    }
    return node;
}
static NSDictionary *tree(AXUIElementRef element, NSString *path, int depth, BOOL inSheet, int *count) {
    if (++*count > 3000 || depth > 18) return @{ @"truncated": @YES };
    // Check the role before reading any values from a native file-list container.
    NSString *role = string(attribute(element, kAXRoleAttribute));
    if ([role isEqual:@"AXBrowser"] || (inSheet &&
        ([@[@"AXScrollArea", @"AXTable", @"AXOutline"] containsObject:role])))
        return @{ @"path": path, @"AXRole": role, @"pruned": @YES };
    inSheet = inSheet || [role isEqual:@"AXSheet"];
    NSMutableDictionary *node = [nodeFields(element) mutableCopy];
    node[@"path"] = path;
    NSMutableArray *output = [NSMutableArray array];
    NSUInteger index = 0;
    for (id child in children(element)) {
        [output addObject:tree((__bridge AXUIElementRef)child,
            [path stringByAppendingFormat:@"/%lu", (unsigned long)index++], depth + 1, inSheet, count)];
        if (*count > 3000) break;
    }
    if (output.count) node[@"children"] = output;
    return node;
}
static BOOL focused(AXUIElementRef application, AXUIElementRef root, AXUIElementRef sheet, pid_t pid) {
    id window = attribute(application, kAXFocusedWindowAttribute);
    return NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == pid && window
        && (CFEqual((__bridge CFTypeRef)window, root) || CFEqual((__bridge CFTypeRef)window, sheet));
}
static BOOL key(CGKeyCode code, CGEventFlags flags, const UniChar *characters, NSUInteger length) {
    CGEventRef down = CGEventCreateKeyboardEvent(NULL, code, true);
    CGEventRef up = CGEventCreateKeyboardEvent(NULL, code, false);
    if (!down || !up) {
        if (down) CFRelease(down);
        if (up) CFRelease(up);
        return NO;
    }
    // Allocate the release event before posting a press; never intentionally leave a modifier down.
    CGEventRef events[2] = {down, up};
    for (int i = 0; i < 2; i++) {
        CGEventRef event = events[i];
        CGEventSetFlags(event, flags);
        if (characters) CGEventKeyboardSetUnicodeString(event, length, characters);
        CGEventPost(kCGHIDEventTap, event);
        usleep(10000);
    }
    CFRelease(down);
    CFRelease(up);
    return YES;
}
static NSDictionary *keyboard(NSDictionary *request, AXUIElementRef application,
                              AXUIElementRef root, AXUIElementRef element) {
    NSString *action = request[@"action"];
    BOOL opening = [action isEqual:@"go-to-folder"];
    BOOL typing = [action isEqual:@"type-folder"];
    NSString *required = opening ? @"save-panel" : @"GoToWindow";
    if (![string(attribute(element, kAXRoleAttribute)) isEqual:@"AXSheet"] ||
        ![string(attribute(element, CFSTR("AXIdentifier"))) isEqual:required]) return failure(@"wrong-sheet");
    pid_t pid = [request[@"pid"] intValue];
    if (!CGPreflightPostEventAccess()) return failure(@"input-permission");
    if (!focused(application, root, element, pid)) return failure(@"focus-changed");
    if (!typing) {
        return key(opening ? 5 : 36, opening ? kCGEventFlagMaskCommand | kCGEventFlagMaskShift : 0, NULL, 0)
            ? @{ @"sent": @YES } : failure(@"input-event-unavailable");
    }
    NSString *value = string(request[@"value"]);
    BOOL directory = NO;
    if (![value hasPrefix:@"/"] || value.length > 1024 ||
        ![NSFileManager.defaultManager fileExistsAtPath:value isDirectory:&directory] || !directory ||
        ![value isEqual:value.stringByResolvingSymlinksInPath]) return failure(@"invalid-output-directory");
    NSMutableArray *fields = [NSMutableArray array];
    for (id child in children(element))
        if ([string(attribute((__bridge AXUIElementRef)child, CFSTR("AXIdentifier"))) isEqual:@"PathTextField"])
            [fields addObject:child];
    if (fields.count != 1) return failure(@"path-field-not-unique");
    AXUIElementRef field = (__bridge AXUIElementRef)fields[0];
    if (AXUIElementSetAttributeValue(field, kAXFocusedAttribute, kCFBooleanTrue) != kAXErrorSuccess)
        return failure(@"path-field-focus-failed");
    id activeField = attribute(application, kAXFocusedUIElementAttribute);
    if (!focused(application, root, element, pid) || !activeField ||
        !CFEqual((__bridge CFTypeRef)activeField, field)) return failure(@"focus-changed");
    if (!key(0, kCGEventFlagMaskCommand, NULL, 0)) return failure(@"input-event-unavailable");
    for (NSUInteger i = 0; i < value.length;) {
        id active = attribute(application, kAXFocusedUIElementAttribute);
        if (!validIdentity(request) || !focused(application, root, element, pid) || !active ||
            !CFEqual((__bridge CFTypeRef)active, field)) return failure(@"focus-changed");
        UniChar characters[2] = {[value characterAtIndex:i], 0};
        NSUInteger length = 1;
        if (CFStringIsSurrogateHighCharacter(characters[0]) && i + 1 < value.length &&
            CFStringIsSurrogateLowCharacter([value characterAtIndex:i + 1])) {
            characters[1] = [value characterAtIndex:i + 1];
            length = 2;
        }
        if (!key(0, 0, characters, length)) return failure(@"input-event-unavailable");
        i += length;
    }
    return @{ @"sent": @YES };
}
static NSDictionary *perform(NSDictionary *request, AXUIElementRef application,
                             AXUIElementRef root, AXUIElementRef element) {
    NSDictionary *expected = request[@"expected"];
    NSDictionary *actual = nodeFields(element);
    if (![expected isKindOfClass:NSDictionary.class]) return failure(@"missing-node-admission");
    for (NSString *field in @[@"AXRole", @"AXSubrole", @"AXTitle", @"AXDescription", @"AXIdentifier"])
        if (![string(actual[field]) isEqual:string(expected[field])]) return failure(@"node-changed");
    if ([actual[@"AXEnabled"] isEqual:@NO]) return failure(@"control-disabled");
    NSString *action = request[@"action"];
    if ([@[@"go-to-folder", @"type-folder", @"confirm-folder"] containsObject:action])
        return keyboard(request, application, root, element);
    AXError error;
    if ([action isEqual:@"frontmost"])
        error = AXUIElementSetAttributeValue(application, kAXFrontmostAttribute, kCFBooleanTrue);
    else if ([action isEqual:@"filename"]) {
        if (![actual[@"AXIdentifier"] isEqual:@"saveAsNameTextField"] ||
            ![request[@"value"] isEqual:@"native-timeline.json"]) return failure(@"invalid-filename");
        error = AXUIElementSetAttributeValue(element, kAXValueAttribute, CFSTR("native-timeline.json"));
    } else if ([action isEqual:@"press"] || [action isEqual:@"raise"])
        error = AXUIElementPerformAction(element, [action isEqual:@"press"] ? kAXPressAction : kAXRaiseAction);
    else return failure(@"unsupported-action");
    return error == kAXErrorSuccess ? @{ @"sent": @YES } : failure(@"ax-action-failed");
}
static NSDictionary *handle(NSDictionary *request) {
    NSString *operation = request[@"operation"];
    if ([operation isEqual:@"probe"]) {
        NSMutableArray *safari = [NSMutableArray array];
        for (NSRunningApplication *app in NSWorkspace.sharedWorkspace.runningApplications)
            if ([app.bundleIdentifier isEqual:@"com.apple.Safari"]) [safari addObject:identity(app.processIdentifier)];
        return @{ @"accessibility": @(AXIsProcessTrusted()), @"postEvents": @(CGPreflightPostEventAccess()),
                  @"macOS": NSProcessInfo.processInfo.operatingSystemVersionString, @"safari": safari };
    }
    if ([operation isEqual:@"identity"]) return identity([request[@"pid"] intValue]);
    if (!AXIsProcessTrusted()) return failure(@"accessibility-permission");
    if (!validIdentity(request)) return failure(@"process-identity-changed");
    NSString *bundle = request[@"bundle"], *scope = request[@"scope"], *name = request[@"name"];
    BOOL safari = [bundle isEqual:@"com.apple.Safari"];
    BOOL development = [bundle isEqual:@""] && [request[@"allowUnbundledDevelopment"] isEqual:@YES]
        && [string(request[@"executable"]) hasSuffix:@"/src-tauri/target/debug/Pivan"];
    if (!safari && !development && !([bundle isEqual:@"com.pivan.app"] || [bundle hasPrefix:@"com.pivan.app."]))
        return failure(@"unsupported-app");
    if (safari && [scope isEqual:@"window"] && ![name hasPrefix:@"Web Inspector — "])
        return failure(@"not-an-inspector");
    if ([scope isEqual:@"menu"] && (!safari || ![name isEqual:@"Develop"])) return failure(@"unsupported-menu");
    AXUIElementRef application = AXUIElementCreateApplication([request[@"pid"] intValue]);
    AXUIElementSetMessagingTimeout(application, 1.0);
    NSArray *candidates;
    if ([scope isEqual:@"menu"]) {
        id bar = attribute(application, kAXMenuBarAttribute);
        candidates = bar ? children((__bridge AXUIElementRef)bar) : @[];
    } else candidates = attribute(application, kAXWindowsAttribute) ?: @[];
    if ([operation isEqual:@"windows"]) {
        NSMutableArray *titles = [NSMutableArray array];
        for (id candidate in candidates) {
            NSString *title = string(attribute((__bridge AXUIElementRef)candidate, kAXTitleAttribute));
            if (!safari || [title hasPrefix:@"Web Inspector — "]) [titles addObject:title];
        }
        CFRelease(application);
        return @{ @"titles": titles };
    }
    NSMutableArray *matches = [NSMutableArray array];
    for (id candidate in candidates)
        if ([string(attribute((__bridge AXUIElementRef)candidate, kAXTitleAttribute)) isEqual:name])
            [matches addObject:candidate];
    if (matches.count != 1) { CFRelease(application); return failure(@"scope-not-unique"); }
    id element = matches[0];
    NSString *ancestorRow = @"";
    for (NSNumber *index in request[@"path"] ?: @[]) {
        if ([string(attribute((__bridge AXUIElementRef)element, kAXRoleAttribute)) isEqual:@"AXRow"])
            ancestorRow = string(attribute((__bridge AXUIElementRef)element, kAXDescriptionAttribute));
        NSArray *items = children((__bridge AXUIElementRef)element);
        if (![index isKindOfClass:NSNumber.class] || index.integerValue < 0 || index.unsignedIntegerValue >= items.count) {
            CFRelease(application); return failure(@"node-path-changed");
        }
        element = items[index.unsignedIntegerValue];
    }
    NSDictionary *result;
    if ([operation isEqual:@"action"]) {
        if (request[@"expectedRow"] && ![request[@"expectedRow"] isEqual:ancestorRow])
            result = failure(@"instrument-row-changed");
        else result = perform(request, application, (__bridge AXUIElementRef)matches[0], (__bridge AXUIElementRef)element);
    } else if ([operation isEqual:@"tree"]) {
        int count = 0;
        result = @{ @"tree": tree((__bridge AXUIElementRef)element, @"", 0, NO, &count) };
    } else result = failure(@"unsupported-operation");
    CFRelease(application);
    return result;
}
int main(void) {
    @autoreleasepool {
        char input[16385];
        size_t length = fread(input, 1, sizeof(input), stdin);
        NSDictionary *result;
        if (length >= sizeof(input)) result = failure(@"request-too-large");
        else {
            NSData *data = [NSData dataWithBytes:input length:length];
            id request = [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL];
            result = [request isKindOfClass:NSDictionary.class] ? handle(request) : failure(@"invalid-request");
        }
        NSData *output = [NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
        fwrite(output.bytes, 1, output.length, stdout);
        puts("");
        return result[@"error"] ? 1 : 0;
    }
}
