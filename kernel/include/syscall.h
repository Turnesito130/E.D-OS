#ifndef EDOS_SYSCALL_H
#define EDOS_SYSCALL_H
#include "scheduler.h"
#define EDOS_SYSCALL_WRITE 0ULL
#define EDOS_SYSCALL_EXIT 1ULL
#define EDOS_SYSCALL_YIELD 2ULL
#define EDOS_SYSCALL_GETPID 3ULL
#define EDOS_SYSCALL_MAX_WRITE 4096ULL
#define EDOS_SYSCALL_COPY_CHUNK 256ULL
#define EDOS_SYSCALL_OK 0ULL
#define EDOS_SYSCALL_EINVAL (~0ULL)
#define EDOS_SYSCALL_ENOSYS (~1ULL)
#define EDOS_SYSCALL_EFAULT (~2ULL)
#define EDOS_SYSCALL_EAGAIN (~3ULL)
typedef struct {
    ed_u64 user_start;
    ed_u64 user_end;
    ed_u64 pid;
    edos_scheduler_t *scheduler;
    int (*copy_from_user)(void *destination, ed_u64 source, ed_u64 length, void *opaque);
    int (*write)(const char *buffer, ed_u64 length, void *opaque);
    void (*yield)(void *opaque);
    void (*exit)(ed_u64 status, void *opaque);
    void *opaque;
} edos_syscall_context_t;
ed_u64 edos_syscall_dispatch(ed_u64 number, ed_u64 arg0, ed_u64 arg1,
                             edos_syscall_context_t *context);
#endif
