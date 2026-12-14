QCC = qcc
TARGET = gcc_ntox86_64
CFLAGS = -std=gnu11 -Wall -Wextra -Werror -O2
SOURCES = main.c client.c server.c

.PHONY: all
all: sync worker

sync: $(SOURCES) messages.h
	$(QCC) -V$(TARGET) $(CFLAGS) -o $@ $(SOURCES)

worker: $(SOURCES) messages.h
	$(QCC) -V$(TARGET) $(CFLAGS) -DWORKER_VARIANT -o $@ $(SOURCES)
