// netblock.so: LD_PRELOAD shim for the step 5 network test.
// Refuses every outgoing connection or datagram except:
//   - the one address in NETBLOCK_ALLOW ("a.b.c.d:port"), i.e. the LLM server
//   - loopback, other than port 53 (so a local DNS stub cannot resolve names for the process)
//   - unix sockets, other than the systemd-resolved and nscd lookup sockets
// Every refusal is appended to NETBLOCK_LOG. Refused calls fail with ENETUNREACH, like a blocked route.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <dlfcn.h>
#include <errno.h>
#include <netinet/in.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static void note(const char *what, const char *dest) {
  const char *path = getenv("NETBLOCK_LOG");
  if (!path) return;
  FILE *f = fopen(path, "a");
  if (!f) return;
  fprintf(f, "pid=%d %s %s\n", (int)getpid(), what, dest);
  fclose(f);
}

static int allowed(const struct sockaddr *addr, const char *what) {
  char dest[256];
  if (!addr) return 1;
  if (addr->sa_family == AF_INET) {
    const struct sockaddr_in *in = (const struct sockaddr_in *)addr;
    char ip[INET_ADDRSTRLEN];
    inet_ntop(AF_INET, &in->sin_addr, ip, sizeof ip);
    int port = ntohs(in->sin_port);
    snprintf(dest, sizeof dest, "%s:%d", ip, port);
    const char *allow = getenv("NETBLOCK_ALLOW");
    if (allow && strcmp(allow, dest) == 0) return 1;
    if ((ntohl(in->sin_addr.s_addr) >> 24) == 127 && port != 53) return 1;
    note(what, dest);
    return 0;
  }
  if (addr->sa_family == AF_INET6) {
    const struct sockaddr_in6 *in6 = (const struct sockaddr_in6 *)addr;
    char ip[INET6_ADDRSTRLEN];
    inet_ntop(AF_INET6, &in6->sin6_addr, ip, sizeof ip);
    int port = ntohs(in6->sin6_port);
    snprintf(dest, sizeof dest, "[%s]:%d", ip, port);
    if (IN6_IS_ADDR_LOOPBACK(&in6->sin6_addr) && port != 53) return 1;
    if (IN6_IS_ADDR_V4MAPPED(&in6->sin6_addr) && in6->sin6_addr.s6_addr[12] == 127 && port != 53) return 1;
    note(what, dest);
    return 0;
  }
  if (addr->sa_family == AF_UNIX) {
    const struct sockaddr_un *un = (const struct sockaddr_un *)addr;
    if (strstr(un->sun_path, "systemd/resolve") || strstr(un->sun_path, "nscd")) {
      note(what, un->sun_path);
      return 0;
    }
  }
  return 1;
}

int connect(int fd, const struct sockaddr *addr, socklen_t len) {
  static int (*real)(int, const struct sockaddr *, socklen_t);
  if (!real) real = dlsym(RTLD_NEXT, "connect");
  if (!allowed(addr, "connect")) { errno = ENETUNREACH; return -1; }
  return real(fd, addr, len);
}

ssize_t sendto(int fd, const void *buf, size_t n, int flags, const struct sockaddr *addr, socklen_t len) {
  static ssize_t (*real)(int, const void *, size_t, int, const struct sockaddr *, socklen_t);
  if (!real) real = dlsym(RTLD_NEXT, "sendto");
  if (!allowed(addr, "sendto")) { errno = ENETUNREACH; return -1; }
  return real(fd, buf, n, flags, addr, len);
}

ssize_t sendmsg(int fd, const struct msghdr *msg, int flags) {
  static ssize_t (*real)(int, const struct msghdr *, int);
  if (!real) real = dlsym(RTLD_NEXT, "sendmsg");
  if (msg && msg->msg_name && !allowed((const struct sockaddr *)msg->msg_name, "sendmsg")) { errno = ENETUNREACH; return -1; }
  return real(fd, msg, flags);
}
