// LD_PRELOAD shim for hosts with glibc < 2.28 (e.g. Amazon Linux 2, glibc 2.26).
//
// Prebuilt native modules in T3's toolchain (vite-plus's `vp`/rolldown binding)
// were linked against a newer glibc and reference two wrappers that glibc 2.26
// lacks, although the kernel supports the underlying syscalls:
//   fcntl64       (glibc 2.28)  on x86_64 it is identical to fcntl
//   memfd_create  (glibc 2.27)  a thin wrapper around the memfd_create syscall
// scripts/lib/compat.mjs builds this file only when the host needs it and
// exports LD_PRELOAD for the processes our scripts start. Nothing else changes.
#define _GNU_SOURCE
#include <fcntl.h>
#include <stdarg.h>
#include <sys/syscall.h>
#include <unistd.h>

#ifndef SYS_memfd_create
#  if defined(__x86_64__)
#    define SYS_memfd_create 319
#  elif defined(__aarch64__)
#    define SYS_memfd_create 279
#  endif
#endif

int fcntl64(int fd, int cmd, ...) {
  va_list ap;
  va_start(ap, cmd);
  void *arg = va_arg(ap, void *);
  va_end(ap);
  return fcntl(fd, cmd, arg);
}

int memfd_create(const char *name, unsigned int flags) {
  return (int)syscall(SYS_memfd_create, name, flags);
}
