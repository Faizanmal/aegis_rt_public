#include "messages.h"

#include <errno.h>
#include <time.h>
#include <unistd.h>

int client(int chid)
{
    Request request = {REQUEST_TAG, REQUEST_VALUE};
    Reply response = {0};
    event("operation_start", now_ns(), request.value, 0);
    int coid = ConnectAttach(0, getpid(), chid, _NTO_SIDE_CHANNEL, 0);
    if (coid == -1) {
        int error = errno;
        event(error == ESRCH ? "unavailable" : "attach_error", now_ns(), 0, error);
        return error;
    }
    uint64_t start = now_ns();
    event("call_start", start, 0, 0);
    uint64_t expiration = start + TIMEOUT_NS;
    if (TimerTimeout(CLOCK_MONOTONIC, TIMER_ABSTIME | _NTO_TIMEOUT_SEND |
                     _NTO_TIMEOUT_REPLY, NULL, &expiration, NULL) == -1) {
        int error = errno;
        event("timer_error", now_ns(), 0, error);
        ConnectDetach(coid);
        return error;
    }
    int status = MsgSend(coid, &request, sizeof(request), &response, sizeof(response));
    int error = status == -1 ? errno : 0;
    uint64_t end = now_ns();
    int result = 0;
    if (status == 0 && response.tag == REPLY_TAG &&
        response.value == request.value && response.sample_ns != 0) {
        event("ok", end, response.value, 0);
        event("sample", end, response.sample_ns, 0);
    } else if (error == ETIMEDOUT) {
        event("timeout", end, 0, error);
        result = error;
    } else {
        event("call_error", end, 0, error);
        result = error ? error : EBADMSG;
    }
    if (ConnectDetach(coid) == -1) {
        error = errno;
        event("detach_error", now_ns(), 0, error);
        return error;
    }
    return result;
}
