#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <inttypes.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/neutrino.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#ifndef __QNXNTO__
#error "This generated system requires QNX"
#endif

#define CONTRACT_ID "771b784e1895abe236f5b13a4180487f3c8d864885bb241031f1ea365e2893cd"
#define SYSTEM_ID "industrial_demo"
#define INTERFACE_ID "control_sensor_sample"
#define CALLER_ID "control"
#define SERVER_ID "sensor_acquisition"
#define TIMEOUT_NS UINT64_C(500000000)
#define BLOCKING_BUDGET_NS UINT64_C(500000000)
#define RESPONSE_DEADLINE_NS UINT64_C(300000000)
#define MAX_AGE_NS UINT64_C(200000000)
#define REQUEST_TAG UINT32_C(0x41454721)
#define RESPONSE_TAG UINT32_C(0x41454722)

typedef struct { uint32_t tag, value; } Request;
typedef struct { uint64_t sample_ns; uint32_t value, tag; } Response;
typedef union { Request request; struct _pulse pulse; } Envelope;
typedef struct { rcvid_t rcvid; Request request; int corrupt; } ReplyWork;
static const char *scenario;
static uint32_t event_sequence;

static uint64_t now_ns(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts) == -1) _Exit(2);
    return (uint64_t)ts.tv_sec * UINT64_C(1000000000) + (uint64_t)ts.tv_nsec;
}

static void event(const char *role, const char *name, uint64_t time_ns,
                  uint64_t data, int error) {
    printf("{\"contract\":\"%s\",\"system\":\"%s\",\"interface\":\"%s\","
           "\"scenario\":\"%s\",\"role\":\"%s\",\"event\":\"%s\","
           "\"event_id\":\"%ld-%" PRIu32 "\",\"ns\":%" PRIu64
           ",\"data\":%" PRIu64 ",\"errno\":%d,\"pid\":%ld}\n",
           CONTRACT_ID, SYSTEM_ID, INTERFACE_ID, scenario, role, name,
           (long)getpid(), ++event_sequence, time_ns, data, error, (long)getpid());
    fflush(stdout);
}

static void *send_reply(void *arg) {
    ReplyWork *work = arg;
    Response response = {now_ns(), work->request.value + (uint32_t)work->corrupt, RESPONSE_TAG};
    event("server", "reply_start", response.sample_ns, response.value, 0);
    int rc = MsgReply(work->rcvid, 0, &response, sizeof(response));
    int error = rc == -1 ? errno : 0;
    event("server", rc == 0 ? "replied" : "reply_error", now_ns(), 0, error);
    return NULL;
}

static int serve_once(int pipefd, int corrupt) {
    int chid = ChannelCreate(0);
    int saved_errno = errno;
    int setup[2] = {chid, chid == -1 ? saved_errno : 0};
    if (write(pipefd, setup, sizeof(setup)) != (ssize_t)sizeof(setup)) _Exit(2);
    close(pipefd);
    if (chid == -1) return 2;
    Envelope msg = {0};
    struct _msg_info info = {0};
    uint64_t receive_timeout = TIMEOUT_NS;
    if (TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, NULL, &receive_timeout, NULL) == -1)
        return 2;
    rcvid_t rcvid = MsgReceive(chid, &msg, sizeof(msg), &info);
    if (rcvid <= 0) {
        int error = rcvid == -1 ? errno : EPROTO;
        event("server", "receive_error", now_ns(), 0, error);
        return 2;
    }
    event("server", "received", now_ns(), msg.request.value, 0);
    if (info.srcmsglen != sizeof(Request) || info.msglen != sizeof(Request) ||
        msg.request.tag != REQUEST_TAG) {
        MsgError(rcvid, EINVAL);
        event("server", "malformed_request", now_ns(), (uint64_t)info.srcmsglen, EINVAL);
        return 1;
    }
    ReplyWork work = {rcvid, msg.request, corrupt};
#ifdef WORKER_VARIANT
    pthread_t thread;
    if (pthread_create(&thread, NULL, send_reply, &work) != 0) {
        MsgError(rcvid, EAGAIN);
        return 2;
    }
    pthread_join(thread, NULL);
#else
    send_reply(&work);
#endif
    ChannelDestroy(chid);
    return 0;
}

static int run_client(const char *mode) {
    int pipefd[2];
    if (pipe(pipefd) != 0) return 2;
    pid_t child = fork();
    if (child == -1) return 2;
    if (child == 0) {
        close(pipefd[0]);
        _Exit(serve_once(pipefd[1], strcmp(mode, "incorrect_response") == 0));
    }
    close(pipefd[1]);
    int setup[2] = {-1, 0};
    if (read(pipefd[0], setup, sizeof(setup)) != (ssize_t)sizeof(setup)) return 2;
    close(pipefd[0]);
    if (setup[0] == -1) {
        int status;
        waitpid(child, &status, 0);
        event("client", "channel_error", now_ns(), 0, setup[1]);
        return 2;
    }
    uint64_t operation_start = now_ns();
    event("client", "operation_start", operation_start, 42, 0);
    int coid = ConnectAttach(0, child, setup[0], _NTO_SIDE_CHANNEL, 0);
    if (coid == -1) {
        int error = errno;
        event("client", "attach_error", now_ns(), 0, error);
        waitpid(child, NULL, 0);
        return 2;
    }
    Request request = {REQUEST_TAG, 42};
    Response response = {0};
    uint64_t call_start = now_ns();
    event("client", "call_start", call_start, request.value, 0);
    uint64_t deadline = call_start + TIMEOUT_NS;
    if (TimerTimeout(CLOCK_MONOTONIC, TIMER_ABSTIME | _NTO_TIMEOUT_SEND |
                     _NTO_TIMEOUT_REPLY, NULL, &deadline, NULL) == -1) return 2;
    int send_rc = MsgSend(coid, &request, sizeof(request), &response, sizeof(response));
    int send_error = send_rc == -1 ? errno : 0;
    uint64_t returned = now_ns();
    event("client", send_rc == 0 ? "response_received" : "timeout", returned,
          send_rc == 0 ? response.value : 0, send_error);
    int status = 0;
    if (send_rc != 0) {
        status = 2;
    } else {
        uint64_t blocking_ns = returned - call_start;
        uint64_t response_ns = returned - operation_start;
        uint64_t age_ns = returned >= response.sample_ns ? returned - response.sample_ns : UINT64_MAX;
        int incorrect = response.tag != RESPONSE_TAG || response.value != request.value ||
                        response.sample_ns == 0;
        if (strcmp(mode, "normal") == 0) {
            if (incorrect || blocking_ns > BLOCKING_BUDGET_NS ||
                response_ns > RESPONSE_DEADLINE_NS || age_ns > MAX_AGE_NS) status = 1;
            event("client", status ? "contract_violation" : "contract_pass", now_ns(),
                  response.value, status ? EBADMSG : 0);
        } else {
            if (!incorrect) status = 1;
            event("client", status ? "fault_not_detected" : "incorrect_response_detected",
                  now_ns(), response.value, status ? 0 : EBADMSG);
        }
        event("client", "measurement_blocking_ns", now_ns(), blocking_ns, 0);
        event("client", "measurement_response_ns", now_ns(), response_ns, 0);
        event("client", "measurement_age_ns", now_ns(), age_ns, 0);
    }
    ConnectDetach(coid);
    int child_status = 0;
    waitpid(child, &child_status, 0);
    uint64_t finished = now_ns();
    event("client", "end", finished, (uint64_t)status, 0);
    return status;
}

int main(int argc, char **argv) {
    if (argc != 2 || (strcmp(argv[1], "normal") && strcmp(argv[1], "incorrect_response"))) {
        fprintf(stderr, "usage: %s normal|incorrect_response\n", argv[0]);
        return 2;
    }
    scenario = argv[1];
    return run_client(scenario);
}
