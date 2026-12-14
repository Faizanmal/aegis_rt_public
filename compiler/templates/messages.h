#ifndef AEGIS_MESSAGES_H
#define AEGIS_MESSAGES_H
#include <stdint.h>
#include <sys/neutrino.h>

#define CONTRACT_ID "$digest"
#define SERVICE_NAME "$service"
#define TIMEOUT_NS UINT64_C($timeout_ns)
#define REPLY_DELAY_NS UINT64_C($reply_delay_ns)
#define REQUEST_VALUE UINT32_C($request_value)
#define REQUEST_TAG UINT32_C(0x41454701)
#define REPLY_TAG UINT32_C(0x41454702)

typedef struct { uint32_t tag, value; } Request;
typedef struct { uint64_t sample_ns; uint32_t value, tag; } Reply;
_Static_assert(sizeof(Request) == 8 && sizeof(Reply) == 16, "unexpected native ABI");

typedef enum { NORMAL, NO_RECEIVE, DELAYED_REPLY, UNAVAILABLE, TIMEOUT } Scenario;
typedef struct { int chid; Scenario scenario; } Server;

uint64_t now_ns(void);
void event(const char *name, uint64_t time_ns, uint64_t data, int error);
int client(int chid);
void *server(void *context);
int probe_empty(int chid);

#endif
