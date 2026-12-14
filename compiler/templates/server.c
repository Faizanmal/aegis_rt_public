#include "messages.h"

#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdlib.h>
#include <time.h>

typedef union { Request request; struct _pulse pulse; } Envelope;
typedef struct { rcvid_t id; Request request; Scenario scenario; } Job;

static void *reply(void *context)
{
    const Job *job = context;
    if (job->scenario == DELAYED_REPLY) {
        struct timespec delay = {REPLY_DELAY_NS / UINT64_C(1000000000),
                                 REPLY_DELAY_NS % UINT64_C(1000000000)};
        while (nanosleep(&delay, &delay) == -1) {
            if (errno != EINTR) {
                int error = errno;
                event("delay_error", now_ns(), 0, error);
                return NULL;
            }
        }
    }
    Reply response = {now_ns(), job->request.value, REPLY_TAG};
    event("reply_start", response.sample_ns, response.value, 0);
    int status = MsgReply(job->id, 0, &response, sizeof(response));
    int error = status == -1 ? errno : 0;
    event(status == 0 ? "replied" : error == ESRCH ? "stale_reply" : "reply_error",
          now_ns(), 0, error);
    return NULL;
}

void *server(void *context)
{
    const Server *configuration = context;
    Envelope incoming = {0};
    struct _msg_info info = {0};
#ifdef WORKER_VARIANT
    int base_policy;
    struct sched_param base_priority;
    int setup_error = pthread_getschedparam(pthread_self(), &base_policy, &base_priority);
    if (setup_error) {
        event("worker_error", now_ns(), 0, setup_error);
        return NULL;
    }
#endif
    uint64_t timeout = TIMEOUT_NS + REPLY_DELAY_NS;
    if (TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, NULL, &timeout, NULL) == -1) {
        int error = errno;
        event("timer_error", now_ns(), 0, error);
        return NULL;
    }
    rcvid_t id = MsgReceive(configuration->chid, &incoming, sizeof(incoming), &info);
    int error = id == -1 ? errno : 0;
    uint64_t received = now_ns();
    if (id <= 0) {
        event("receive_error", received, 0, error);
        return NULL;
    }
    if (info.srcmsglen != (int)sizeof(Request) || info.msglen != (int)sizeof(Request) ||
        info.dstmsglen != (int)sizeof(Reply) ||
        incoming.request.tag != REQUEST_TAG) {
        event("invalid_message", received, info.srcmsglen, EINVAL);
        MsgError(id, EINVAL);
        return NULL;
    }
    event("received", received, incoming.request.value, 0);
    Job job = {id, incoming.request, configuration->scenario};
#ifdef WORKER_VARIANT
    pthread_t worker;
    pthread_attr_t attributes;
    error = pthread_attr_init(&attributes);
    if (!error) {
        error = pthread_attr_setinheritsched(&attributes, PTHREAD_EXPLICIT_SCHED);
        if (!error)
            error = pthread_attr_setschedpolicy(&attributes, base_policy);
        if (!error)
            error = pthread_attr_setschedparam(&attributes, &base_priority);
        if (!error)
            error = pthread_create(&worker, &attributes, reply, &job);
        pthread_attr_destroy(&attributes);
    }
    if (error) {
        event("worker_error", now_ns(), 0, error);
        MsgError(id, error);
        return NULL;
    }
    error = pthread_join(worker, NULL);
    if (error) {
        event("worker_error", now_ns(), 0, error);
        /* Keep the stack-owned job alive until process termination. */
        _Exit(2);
    }
#else
    reply(&job);
#endif
    return NULL;
}

int probe_empty(int chid)
{
    Envelope incoming;
    uint64_t start = now_ns();
    uint64_t expiration = start + TIMEOUT_NS;
    event("probe_start", start, 0, 0);
    if (TimerTimeout(CLOCK_MONOTONIC, TIMER_ABSTIME | _NTO_TIMEOUT_RECEIVE,
                     NULL, &expiration, NULL) == -1) {
        int error = errno;
        event("timer_error", now_ns(), 0, error);
        return 1;
    }
    rcvid_t id = MsgReceive(chid, &incoming, sizeof(incoming), NULL);
    int error = id == -1 ? errno : 0;
    event(error == ETIMEDOUT ? "queue_empty" : "queue_error", now_ns(), 0, error);
    if (id > 0)
        MsgError(id, EINVAL);
    return error == ETIMEDOUT ? 0 : 1;
}
