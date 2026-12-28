// Read one JavaScript program from stdin. Expose only a monotonic clock.
#include <JavaScriptCore/JavaScript.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>

static JSValueRef now(JSContextRef ctx, JSObjectRef fn, JSObjectRef self,
                      size_t argc, const JSValueRef argv[], JSValueRef *error) {
    return JSValueMakeNumber(ctx, clock_gettime_nsec_np(CLOCK_UPTIME_RAW) / 1e6);
}

int main(void) {
    char *source = NULL;
    size_t capacity = 0;
    if (getdelim(&source, &capacity, '\0', stdin) < 0 || ferror(stdin)) return 2;
    JSGlobalContextRef ctx = JSGlobalContextCreate(NULL);
    JSStringRef name = JSStringCreateWithUTF8CString("now");
    JSObjectSetProperty(ctx, JSContextGetGlobalObject(ctx), name,
                        JSObjectMakeFunctionWithCallback(ctx, name, now), 0, NULL);
    JSStringRelease(name);
    JSStringRef script = JSStringCreateWithUTF8CString(source);
    free(source);
    JSValueRef error = NULL;
    JSValueRef result = JSEvaluateScript(ctx, script, NULL, NULL, 1, &error);
    JSStringRelease(script);
    JSStringRef text = JSValueToStringCopy(ctx, error ? error : result, NULL);
    size_t size = JSStringGetMaximumUTF8CStringSize(text);
    char *output = malloc(size);
    if (!output) return 2;
    JSStringGetUTF8CString(text, output, size);
    fprintf(error ? stderr : stdout, "%s\n", output);
    free(output);
    JSStringRelease(text);
    JSGlobalContextRelease(ctx);
    return error ? 1 : 0;
}
