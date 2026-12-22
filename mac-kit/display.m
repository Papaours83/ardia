#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>

@interface CGVirtualDisplayMode : NSObject
- (instancetype)initWithWidth:(NSUInteger)width height:(NSUInteger)height refreshRate:(double)rate;
@end
@interface CGVirtualDisplaySettings : NSObject
@property(nonatomic) unsigned int hiDPI;
@property(nonatomic, retain) NSArray* modes;
@end
@interface CGVirtualDisplayDescriptor : NSObject
@property(nonatomic, retain) dispatch_queue_t queue;
@property(nonatomic, copy) NSString* name;
@property(nonatomic) unsigned int maxPixelsWide, maxPixelsHigh, serialNum, productID, vendorID;
@property(nonatomic) CGSize sizeInMillimeters;
@property(nonatomic, copy) void (^terminationHandler)(id, id);
@end
@interface CGVirtualDisplay : NSObject
@property(nonatomic, readonly) unsigned int displayID;
- (instancetype)initWithDescriptor:(CGVirtualDisplayDescriptor*)descriptor;
- (BOOL)applySettings:(CGVirtualDisplaySettings*)settings;
@end

static void Report(const char* when) {
  for (NSScreen* screen in NSScreen.screens) {
    printf("SCREEN %s: %.0fx%.0f points at %.0f,%.0f, scale %.1f%s\n", when, screen.frame.size.width, screen.frame.size.height,
           screen.frame.origin.x, screen.frame.origin.y, screen.backingScaleFactor, screen == NSScreen.screens.firstObject ? " (main)" : "");
  }
  fflush(stdout);
}

int main(void) {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    Report("before");
    if (NSScreen.screens.firstObject.backingScaleFactor >= 2) return 0;
    CGDirectDisplayID old = CGMainDisplayID();
    CGVirtualDisplayDescriptor* descriptor = [[NSClassFromString(@"CGVirtualDisplayDescriptor") alloc] init];
    descriptor.queue = dispatch_get_main_queue();
    descriptor.name = @"Film";
    descriptor.maxPixelsWide = 2880;
    descriptor.maxPixelsHigh = 1800;
    descriptor.sizeInMillimeters = CGSizeMake(330, 206);
    descriptor.serialNum = 1;
    descriptor.productID = 0x1234;
    descriptor.vendorID = 0x3456;
    CGVirtualDisplay* display = [[NSClassFromString(@"CGVirtualDisplay") alloc] initWithDescriptor:descriptor];
    CGVirtualDisplaySettings* settings = [[NSClassFromString(@"CGVirtualDisplaySettings") alloc] init];
    settings.hiDPI = 1;
    settings.modes = @[ [[NSClassFromString(@"CGVirtualDisplayMode") alloc] initWithWidth:1440 height:900 refreshRate:60] ];
    printf("SCREEN virtual display %u, settings applied: %d\n", display.displayID, [display applySettings:settings]);
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:2]];
    CGDisplayConfigRef change;
    if (CGBeginDisplayConfiguration(&change) == kCGErrorSuccess) {
      CGConfigureDisplayOrigin(change, display.displayID, 0, 0);
      CGConfigureDisplayOrigin(change, old, 1440, 0);
      printf("SCREEN made it the main one: %d\n", CGCompleteDisplayConfiguration(change, kCGConfigureForSession));
    }
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:3]];
    Report("after");
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:6900]];
    [display self];
  }
  return 0;
}
