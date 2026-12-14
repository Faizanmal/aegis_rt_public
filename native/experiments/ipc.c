#include <devctl.h>
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/neutrino.h>
#include <sys/procfs.h>
#include <sys/states.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#ifndef __QNXNTO__
#error This experiment requires QNX
#endif

#define WINDOW_NS UINT64_C(2000000000)
#define TAG UINT32_C(0x41454701)
#define PULSE_CODE _PULSE_CODE_MINAVAIL

typedef struct { uint32_t tag, value; } Request;
typedef union { struct _pulse pulse; Request request; } Envelope;
typedef struct {
    int coid, timer_flags, priority, status, error;
    atomic_int tid;
} Sender;

static const char *experiment;

static uint64_t now(void)
{
    struct timespec time;
    if (clock_gettime(CLOCK_MONOTONIC, &time) == -1)
        exit(2);
    return (uint64_t)time.tv_sec * UINT64_C(1000000000) + (uint64_t)time.tv_nsec;
}

static void record(const char *name, int64_t value, int error)
{
    printf("{\"experiment\":\"%s\",\"event\":\"%s\",\"ns\":%" PRIu64
           ",\"value\":%" PRId64 ",\"error\":%d}\n",
           experiment, name, now(), value, error);
    fflush(stdout);
}

static void require(int condition, const char *name, int error)
{
    if (!condition) {
        record(name, 0, error);
        exit(1);
    }
}

static int attach(pid_t pid, int chid)
{
    int coid = ConnectAttach(0, pid, chid, _NTO_SIDE_CHANNEL, 0);
    require(coid >= 0, "attach_error", errno);
    return coid;
}

static rcvid_t receive(int chid, Envelope *message, struct _msg_info *info)
{
    uint64_t timeout = WINDOW_NS;
    int rc = TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, NULL, &timeout, NULL);
    if (rc == -1) {
        int error = errno;
        require(0, "receive_timer_error", error);
    }
    return MsgReceive(chid, message, sizeof(*message), info);
}

static int call(int coid, int flags, const void *request, size_t length)
{
    uint64_t timeout = WINDOW_NS;
    int rc = TimerTimeout(CLOCK_MONOTONIC, flags, NULL, &timeout, NULL);
    if (rc == -1) {
        int error = errno;
        require(0, "send_timer_error", error);
    }
    return MsgSend(coid, request, length, NULL, 0);
}

static void *send_request(void *context)
{
    Sender *sender = context;
    if (sender->priority) {
        struct sched_param params = {.sched_priority = sender->priority};
        int rc = pthread_setschedparam(pthread_self(), SCHED_RR, &params);
        require(!rc, "sender_priority_error", rc);
    }
    atomic_store(&sender->tid, gettid());
    Request request = {TAG, 42};
    sender->status = call(sender->coid, sender->timer_flags, &request, sizeof(request));
    sender->error = sender->status == -1 ? errno : 0;
    record("send_return", sender->status, sender->error);
    return NULL;
}

static int status_of(pthread_t tid, procfs_status *status)
{
    char path[64];
    snprintf(path, sizeof(path), "/proc/%ld/ctl", (long)getpid());
    int fd = open(path, O_RDONLY);
    if (fd == -1)
        return errno;
    *status = (procfs_status){.tid = tid};
    int error = devctl(fd, DCMD_PROC_TIDSTATUS, status, sizeof(*status), NULL);
    close(fd);
    return error ? error : status->tid == tid ? 0 : ESRCH;
}

static void observe(Sender *sender, int state, const char *name)
{
    uint64_t end = now() + WINDOW_NS;
    const struct timespec interval = {0, 1000000};
    while (now() < end) {
        int tid = atomic_load(&sender->tid);
        if (tid != 0) {
            procfs_status status;
            int error = status_of(tid, &status);
            if (!error && status.state == state) {
                record(name, state, 0);
                return;
            }
            require(!error || error == ESRCH, "thread_status_error", error);
        }
        nanosleep(&interval, NULL);
    }
    require(0, "state_not_observed", 0);
}

static pthread_t start(Sender *sender)
{
    pthread_t thread;
    int error = pthread_create(&thread, NULL, send_request, sender);
    require(!error, "thread_create_error", error);
    return thread;
}

static void join(pthread_t thread)
{
    int error = pthread_join(thread, NULL);
    require(!error, "thread_join_error", error);
}

static void blocking(int chid, int coid, int reply, int unblock)
{
    Sender sender = {.coid = coid, .timer_flags = reply ? _NTO_TIMEOUT_REPLY : _NTO_TIMEOUT_SEND};
    pthread_t thread = start(&sender);
    Envelope message;
    rcvid_t id = 0;
    if (reply) {
        id = receive(chid, &message, NULL);
        require(id > 0, "expected_request", errno);
    }
    observe(&sender, reply ? STATE_REPLY : STATE_SEND, reply ? "STATE_REPLY" : "STATE_SEND");
    if (unblock) {
        record("unblock_request_id", id, 0);
        /* Longer than the sender timer to let an already-received request expire. */
        uint64_t timeout = WINDOW_NS * 2;
        if (TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, NULL, &timeout, NULL) == -1) {
            int error = errno;
            require(0, "pulse_timer_error", error);
        }
        rcvid_t pulse_id = MsgReceive(chid, &message, sizeof(message), NULL);
        record("unblock_receive_id", pulse_id, pulse_id == -1 ? errno : 0);
        if (pulse_id == 0) {
            record("unblock_pulse_code", message.pulse.code, 0);
            record("unblock_pulse_value",
                   (int64_t)(intptr_t)message.pulse.value.sival_ptr, 0);
        }
        require(pulse_id == 0 && message.pulse.code == _PULSE_CODE_UNBLOCK &&
                (rcvid_t)(uintptr_t)message.pulse.value.sival_ptr == id,
                "missing_unblock_pulse", errno);
        record("unblock_pulse", id, 0);
        require(MsgError(id, ECANCELED) == 0, "unblock_resolution_error", errno);
    }
    join(thread);
    require(sender.status == -1 && sender.error == (unblock ? ECANCELED : ETIMEDOUT),
            "unexpected_send_result", sender.error);
    if (reply && !unblock) {
        int rc = MsgReply(id, 0, NULL, 0);
        int error = errno;
        require(rc == -1 && error == ESRCH, "expected_stale_reply", error);
        record("stale_reply", rc, error);
    }
}

static void pulse(int chid, int coid)
{
    int rc = MsgSendPulse(coid, -1, PULSE_CODE, 42);
    require(rc == 0, "pulse_send_error", errno);
    Envelope message;
    rcvid_t id = receive(chid, &message, NULL);
    require(id == 0 && message.pulse.code == PULSE_CODE &&
            message.pulse.value.sival_int == 42, "wrong_pulse", errno);
    record("pulse", 42, 0);
}

static void *send_validation_cases(void *context)
{
    int coid = *(const int *)context;
    Request request = {TAG, 42};
    uint32_t long_request[] = {TAG, 42, 1, 2, 3, 4, 5, 6};
    Request wrong_tag = {0, 42};
    const void *requests[] = {&request, &request, long_request, &wrong_tag};
    const size_t sizes[] = {sizeof(request), sizeof(request.tag), sizeof(long_request), sizeof(wrong_tag)};
    for (size_t i = 0; i < sizeof(sizes) / sizeof(sizes[0]); ++i) {
        int rc = call(coid, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, requests[i], sizes[i]);
        int error = rc == -1 ? errno : 0;
        require(i == 0 ? rc == 42 : rc == -1 && error == EINVAL,
                "unexpected_validation_reply", error);
    }
    return NULL;
}

static void validate(int chid, int coid)
{
    pthread_t thread;
    int error = pthread_create(&thread, NULL, send_validation_cases, &coid);
    require(!error, "thread_create_error", error);
    const char *events[] = {"valid", "short", "oversized", "wrong_tag"};
    for (size_t i = 0; i < sizeof(events) / sizeof(events[0]); ++i) {
        Envelope message = {0};
        struct _msg_info info;
        rcvid_t id = receive(chid, &message, &info);
        require(id > 0, "receive_error", errno);
        int valid = info.srcmsglen == (int)sizeof(Request) &&
                    info.msglen == (int)sizeof(Request) && message.request.tag == TAG;
        require(valid == (i == 0), "wrong_validation_result", 0);
        record(events[i], (int)info.srcmsglen, 0);
        int rc = valid ? MsgReply(id, (int)message.request.value, NULL, 0) : MsgError(id, EINVAL);
        require(rc == 0, "validation_reply_error", errno);
    }
    join(thread);
}

static void priority(int chid, int coid, int fixed)
{
    struct sched_param params = {.sched_priority = 10};
    int error = pthread_setschedparam(pthread_self(), SCHED_RR, &params);
    if (error) {
        record("scheduling_unavailable", 0, error);
        exit(77);
    }
    Sender sender = {.coid = coid, .timer_flags = _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, .priority = 12};
    pthread_t thread = start(&sender);
    Envelope message;
    struct _msg_info info;
    rcvid_t id = receive(chid, &message, &info);
    require(id > 0, "receive_error", errno);
    procfs_status status;
    error = status_of(gettid(), &status);
    require(!error, "thread_status_error", error);
    record("receiver_effective_priority", status.priority, 0);
    record("receiver_real_priority", status.real_priority, 0);
    record("sender_message_priority", info.priority, 0);
    require(info.priority == 12 && status.priority == (fixed ? 10 : 12),
            "unexpected_priority", 0);
    require(MsgReply(id, 0, NULL, 0) == 0, "reply_error", errno);
    join(thread);
    require(sender.status == 0, "unexpected_send_result", sender.error);
}

static pid_t start_process(int respond, int *chid)
{
    int endpoints[2];
    require(pipe(endpoints) == 0, "pipe_error", errno);
    pid_t child = fork();
    require(child >= 0, "fork_error", errno);
    if (child == 0) {
        close(endpoints[0]);
        int channel = ChannelCreate(0);
        int details[] = {channel, channel == -1 ? errno : 0};
        if (write(endpoints[1], details, sizeof(details)) != (ssize_t)sizeof(details))
            _exit(2);
        close(endpoints[1]);
        if (channel == -1)
            _exit(2);
        if (!respond) {
            sleep(8);
            _exit(2);
        }
        Envelope message;
        rcvid_t id = receive(channel, &message, NULL);
        _exit(id > 0 && MsgReply(id, 0, NULL, 0) == 0 ? 0 : 2);
    }
    close(endpoints[1]);
    int details[2];
    ssize_t length = read(endpoints[0], details, sizeof(details));
    close(endpoints[0]);
    require(length == (ssize_t)sizeof(details), "child_start_error", errno);
    if (details[0] == -1) {
        waitpid(child, NULL, 0);
        record("public_channel_unavailable", 0, details[1]);
        exit(77);
    }
    *chid = details[0];
    return child;
}

static void restart(void)
{
    int chid;
    pid_t child = start_process(0, &chid);
    int coid = attach(child, chid);
    Sender sender = {.coid = coid, .timer_flags = _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY};
    pthread_t thread = start(&sender);
    observe(&sender, STATE_SEND, "STATE_SEND");
    int status;
    require(kill(child, SIGKILL) == 0, "kill_child_error", errno);
    require(waitpid(child, &status, 0) == child && WIFSIGNALED(status) &&
            WTERMSIG(status) == SIGKILL, "expected_child_termination", errno);
    join(thread);
    require(sender.status == -1 && sender.error == ESRCH, "expected_server_death", sender.error);
    Request request = {TAG, 42};
    int rc = call(coid, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, &request, sizeof(request));
    int error = errno;
    require(rc == -1 && error == EBADF, "expected_stale_connection", error);
    record("stale_connection", rc, error);
    require(ConnectDetach(coid) == 0, "detach_error", errno);
    child = start_process(1, &chid);
    coid = attach(child, chid);
    rc = call(coid, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, &request, sizeof(request));
    require(rc == 0, "reconnect_send_error", errno);
    require(waitpid(child, &status, 0) == child && WIFEXITED(status) &&
            WEXITSTATUS(status) == 0, "replacement_error", errno);
    record("reconnected", rc, 0);
    require(ConnectDetach(coid) == 0, "detach_error", errno);
}

int main(int argc, char **argv)
{
    if (argc != 2)
        return 2;
    experiment = argv[1];
    if (!strcmp(experiment, "restart")) {
        restart();
    } else {
        int unblock = !strcmp(experiment, "unblock");
        int fixed = !strcmp(experiment, "fixed");
        int chid = ChannelCreate(_NTO_CHF_PRIVATE | (unblock ? _NTO_CHF_UNBLOCK : 0) |
                                 (fixed ? _NTO_CHF_FIXED_PRIORITY : 0));
        require(chid >= 0, "channel_error", errno);
        int coid = attach(getpid(), chid);
        if (!strcmp(experiment, "pulse"))
            pulse(chid, coid);
        else if (!strcmp(experiment, "send") || !strcmp(experiment, "reply") || unblock)
            blocking(chid, coid, strcmp(experiment, "send") != 0, unblock);
        else if (!strcmp(experiment, "inherit") || fixed)
            priority(chid, coid, fixed);
        else if (!strcmp(experiment, "validation"))
            validate(chid, coid);
        else
            return 2;
        require(ConnectDetach(coid) == 0, "detach_error", errno);
        require(ChannelDestroy(chid) == 0, "destroy_error", errno);
    }
    record("pass", 0, 0);
    return 0;
}
