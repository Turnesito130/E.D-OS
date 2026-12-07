# Eden-OS: roadmap to a usable operating system

This document is the engineering plan for turning the current kernel and service prototypes into a coherent OS. It deliberately distinguishes implemented foundations from hardware-backed, production-ready functionality.

## Current verified project boundaries (2026-12-07)

- Kernel PR #3: user address-space isolation and checked user-memory copies. The PR description explicitly lists scheduler/process lifecycle, stable syscall ABI, page-fault recovery, frame ownership, FPU/SIMD, SMP, stress testing and hardware validation as remaining work.
- Kernel PR #6: Ethernet/ARP/IPv4/UDP parsing and Bluetooth HCI packet/event foundations. It explicitly does **not** yet provide a NIC driver, DMA, DHCP, DNS, TCP, sockets, HTTP, USB/xHCI, L2CAP, pairing or Bluetooth profiles. Therefore it is not yet real Internet or Bluetooth connectivity.
- Eden ID PR #4: account/session and pairing hardening, with production blockers still including passkeys/device-bound credentials, email verification, end-to-end encryption, external security review, TLS deployment, backups and broader rate limiting.
- A web UI or simulator must never be described as native hardware integration.

## Engineering order and completion gates

### 1. Kernel execution and memory safety
1. Stabilize syscall ABI and error conventions.
2. Add page-fault-safe user-copy recovery and guard-page tests.
3. Define physical-frame ownership and reclamation.
4. Implement scheduler, task states, context switching, timers and process exit/reaping.
5. Add FPU/SIMD context management, then SMP only after single-core invariants are tested.
**Exit gate:** deterministic QEMU tests for process creation, scheduling, isolation, faults, cleanup and stress; no unexplained CI failures.

### 2. Storage and filesystem
1. Define block-device interface and asynchronous I/O contract.
2. Implement a read-only filesystem path first, then safe writes.
3. Add journaling or copy-on-write metadata, checksums and mount-time consistency checks.
4. Add quotas, permissions, crash-recovery and power-loss fault injection.
**Exit gate:** corruption/fault-injection tests, clean recovery after simulated interruption, and no data-loss claims without evidence.

### 3. Drivers and device model
1. Formalize driver model, PCI discovery, interrupts, DMA mapping and IOMMU strategy.
2. Prioritize virtio block and virtio-net for reproducible QEMU testing.
3. Add framebuffer/display and input abstractions; then audio.
4. Add USB host controller support before USB Bluetooth transport; camera and other sensors come after stable USB/device permissions.
**Exit gate:** each driver has lifecycle, bounds checking, timeout/error handling, tests and documented supported hardware. QEMU success is not physical-device certification.

### 4. Network and Bluetooth
1. Finish virtio-net/e1000 transmit/receive and DMA-safe ring management.
2. Add DHCP, DNS, TCP, sockets and TLS through a documented network API.
3. Add USB host controller and Bluetooth HCI transport.
4. Add L2CAP, pairing, bonding, security policy and selected profiles.
**Exit gate:** QEMU network tests against a controlled peer, encrypted HTTPS test, and Bluetooth protocol tests. Physical hardware support is reported separately.

### 5. Security model
1. Define users, capabilities, object permissions and least-privilege defaults.
2. Add process isolation, syscall validation, secure boot/update design and secret storage.
3. Add app sandboxing, permission prompts, audit trail and revocation.
4. Complete Eden ID integration only over TLS, with verified recovery and device-bound authentication.
5. Commission independent security review before production claims.
**Exit gate:** threat model, negative tests, key lifecycle and recovery tests; no claim of end-to-end encryption until implemented and independently tested.

### 6. Power and reliability
1. Add monotonic timers, idle accounting and CPU idle states where supported.
2. Add battery/charging interfaces and device power-management hooks.
3. Add suspend/resume only after drivers can quiesce and restore state safely.
4. Measure idle, active and suspend power on real supported hardware.
**Exit gate:** repeatable battery/power measurements and resume stress tests. Emulation cannot validate battery life.

### 7. User experience and system services
1. Define stable app/runtime APIs, windowing/compositor, input, notifications and accessibility.
2. Build Settings, Files, Photos, Camera and Clock as real apps against those APIs.
3. Integrate genuine third-party apps only through supported installation/runtime mechanisms; website shortcuts are labelled as shortcuts, not installed apps.
4. Add update manager, rollback and recovery environment.
**Exit gate:** apps use system services, preserve state, handle permission denial and survive restart/update tests.

### 8. Eden ecosystem
1. Eden ID device enrollment and revocation.
2. Eden Cloud sync protocol with versioning, conflict resolution, offline queue and explicit backup/restore.
3. End-to-end encryption with audited key management.
4. AirTrad local discovery and authenticated encrypted transfer.
5. e-Taber package repository, signing, provenance, sandbox permissions and rollback.
6. Ibi integration through explicit permission-scoped system APIs.
**Exit gate:** multi-device integration tests, account recovery, key-loss scenarios, sync conflict tests and security review.

## Rules for reporting progress

- Keep work on feature branches and open draft PRs; do not merge to `main` without explicit authorization.
- Report exact commit, branch, tests actually run and their result.
- Separate code implemented, CI passed, QEMU-tested and physical-hardware-tested.
- Never award a 10/10 while a gate above is open.
- "Complete" means the relevant exit gate passes, not merely that a module compiles.
