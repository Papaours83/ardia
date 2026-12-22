#include <atomic>
#include <mach/mach.h>
#include <unistd.h>

static thread_local int hold_ms = 0;
std::atomic<int> f6_held{0};
std::atomic<int> f6_calls{0};

static thread_local int hold_at = 1;
void f6_hold(int ms, int at) { hold_ms = ms; hold_at = at; }

static mach_msg_return_t held_mach_msg(mach_msg_header_t* msg, mach_msg_option_t option, mach_msg_size_t send, mach_msg_size_t receive, mach_port_name_t name, mach_msg_timeout_t timeout, mach_port_name_t notify) {
  if (hold_ms) {
    f6_calls++;
    if (f6_calls == hold_at && hold_ms > 1) {
      f6_held = 1;
      usleep(hold_ms * 1000);
      f6_held = 2;
    }
  }
  return mach_msg(msg, option, send, receive, name, timeout, notify);
}

__attribute__((used, section("__DATA,__interpose"))) static struct { const void *now, *was; } swaps[] = {
  {(const void*)held_mach_msg, (const void*)mach_msg},
};
