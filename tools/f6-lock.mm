#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <atomic>
#include <functional>
#include <map>
#include <string>
#include <thread>
#include <vector>

extern std::atomic<int> f6_held;
extern std::atomic<int> f6_calls;
void f6_hold(int ms, int at);
extern "C" Boolean CGDisplayUsesForceToGray(void);

static double now_ms() { return CACurrentMediaTime() * 1000; }

int main(int argc, char** argv) {
  @autoreleasepool {
    std::string worker = argv[1], question = argv[2], mode = argv[3];
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    NSScreen* screen = NSScreen.screens.firstObject;
    CGDirectDisplayID display = [screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
    NSWindow* window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 50, 50) styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
    double sink = 0;
    std::map<std::string, std::function<void()>> ask = {
      {"refresh", [&] { sink += screen.minimumRefreshInterval; }},
      {"frames", [&] { sink += screen.maximumFramesPerSecond; }},
      {"name", [&] { sink += screen.localizedName.length; }},
      {"visible", [&] { sink += screen.visibleFrame.size.height; }},
      {"frame", [&] { sink += screen.frame.size.height; }},
      {"screens", [&] { sink += NSScreen.screens.count; }},
      {"device", [&] { sink += screen.deviceDescription.count; }},
      {"scale", [&] { sink += screen.backingScaleFactor; }},
      {"color", [&] { sink += screen.colorSpace.numberOfColorComponents; }},
      {"rotation", [&] { sink += CGDisplayRotation(display); }},
      {"bounds", [&] { sink += CGDisplayBounds(display).size.height; }},
      {"gray", [&] { sink += CGDisplayUsesForceToGray(); }},
      {"builtin", [&] { sink += CGDisplayIsBuiltin(display); }},
      {"mouse", [&] { sink += NSEvent.mouseLocation.x; }},
      {"window", [&] { [window setFrame:NSMakeRect(0, 0, 60 + sink / 1e9, 60) display:NO]; [CATransaction flush]; }},
      {"cgmode", [&] { CGDisplayModeRef m = CGDisplayCopyDisplayMode(display); sink += CGDisplayModeGetRefreshRate(m); CGDisplayModeRelease(m); }},
      {"uuid", [&] { CFUUIDRef u = CGDisplayCreateUUIDFromDisplayID(display); sink += u != nullptr; if (u) CFRelease(u); }},
      {"nothing", [] {}},
    };
    if (mode == "warm") { ask[worker](); ask[question](); }
    if (mode == "count") {
      int first = 0;
      f6_hold(1, 1); ask[question](); first = f6_calls; ask[question](); f6_hold(0, 1);
      printf("%s first %d again %d\n", question.c_str(), first, f6_calls - first);
      return 0;
    }
    if (mode == "stress") {
      std::atomic<bool> stop{false}; std::atomic<long> wrong{0}, asked{0};
      NSRect right = screen.visibleFrame; double rate = screen.minimumRefreshInterval; NSString* name = screen.localizedName;
      std::vector<std::thread> many;
      for (int i = 0; i < 4; i++) many.emplace_back([&] { while (!stop) @autoreleasepool { NSScreen* s = NSScreen.screens.firstObject; wrong += !NSEqualRects(s.visibleFrame, right) || s.minimumRefreshInterval != rate || ![s.localizedName isEqual:name]; asked++; } });
      double end = now_ms() + 15000; long main_asked = 0;
      while (now_ms() < end) @autoreleasepool { for (auto& [k, f] : ask) if (k != "window") f(); wrong += !NSEqualRects(screen.visibleFrame, right); main_asked++; }
      stop = true; for (auto& t : many) t.join();
      printf("stress: worker rounds %ld, main rounds %ld, wrong %ld\n", asked.load(), main_asked, wrong.load());
      return 0;
    }
    std::atomic<bool> done{false};
    double worker_ms = 0;
    std::thread thread([&] {
      @autoreleasepool {
        f6_hold(1000, argc > 4 ? atoi(argv[4]) : 1);
        double start = now_ms();
        ask[worker]();
        worker_ms = now_ms() - start;
        f6_hold(0, 1);
        done = true;
      }
    });
    while (!done && f6_held == 0) usleep(200);
    bool held = f6_held == 1;
    double start = now_ms();
    ask[question]();
    double took = now_ms() - start;
    bool still = f6_held == 1;
    thread.join();
    printf("%s\t%s\t%s\t%.1f\t%.0f\t%d\t%d\t%d\n", mode.c_str(), worker.c_str(), question.c_str(), took, worker_ms, f6_calls.load(), held, still);
  }
}
