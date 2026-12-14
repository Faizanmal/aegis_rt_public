#include "messages.h"

#include <errno.h>
#include <inttypes.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#ifndef __QNXNTO__
#error Phase 00 requires a native QNX build
#endif
#ifdef WORKER_VARIANT
#define VARIANT "worker"
#else
#define VARIANT "sync"
#endif

static const char *scenario_name;

uint64_t now_ns(void)
{
    struct timespec time;
    if (clock_gettime(CLOCK_MONOTONIC, &time) == -1)
        exit(2);
    return (uint64_t)time.tv_sec * UINT64_C(1000000000) + (uint64_t)time.tv_nsec;
}

void event(const char *name, uint64_t time_ns, uint64_t data, int error)
{
    if (printf("{\"contract\":\"%s\",\"variant\":\"%s\",\"scenario\":\"%s\","
               "\"event\":\"%s\",\"ns\":%" PRIu64 ",\"data\":%" PRIu64 ",\"errno\":%d}\n",
               CONTRACT_ID, VARIANT, scenario_name, name, time_ns, data, error) < 0)
        _Exit(2);
}

int main(int argc, char **argv)
{
    const char *names[] = {$scenario_names};
    if (argc != 2)
        return 2;
    size_t index = 0;
    while (index < sizeof(names) / sizeof(names[0]) && strcmp(argv[1], names[index]))
        ++index;
    if (index == sizeof(names) / sizeof(names[0]))
        return 2;
    scenario_name = names[index];
    Scenario mode = (Scenario)index;

    int chid = ChannelCreate(_NTO_CHF_PRIVATE);
    if (chid == -1) {
        perror("ChannelCreate");
        return 2;
    }
    if (mode == UNAVAILABLE && ChannelDestroy(chid) == -1) {
        perror("ChannelDestroy");
        return 2;
    }
    Server configuration = {chid, mode};
    pthread_t receiver;
    int receive = mode == NORMAL || mode == DELAYED_REPLY;
    if (receive && pthread_create(&receiver, NULL, server, &configuration))
        return 2;

    int result = client(chid);
    int expected = mode == NORMAL ? 0 : mode == UNAVAILABLE ? ESRCH : ETIMEDOUT;
    int status = result != expected;
    if (receive && pthread_join(receiver, NULL))
        return 2;
    if (mode == TIMEOUT)
        status |= probe_empty(chid);
    if (mode != UNAVAILABLE && ChannelDestroy(chid) == -1)
        return 2;
    event("end", now_ns(), 0, 0);
    return fflush(stdout) == 0 ? status : 2;
}
