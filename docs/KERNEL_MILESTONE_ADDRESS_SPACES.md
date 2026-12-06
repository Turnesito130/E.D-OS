# E.D-OS kernel milestone: per-task address spaces

## Implemented

- Each scheduler task can carry its own physical PML4 root.
- The scheduler has a configurable address-space loader; the x86-64 kernel implementation loads the selected root through CR3.
- Both interrupt-driven preemption and cooperative/blocking context switches select the target task's address space.
- Tasks without a private root fall back to the configured kernel root.
- The kernel-half PML4 entries are shared supervisor-only mappings; user mappings remain task-specific.
- The boot test creates two independent address spaces. Both map the same user virtual address to different physical counter pages. Two preempted tasks increment that same virtual address and the monitor verifies that both physical counters independently reach the threshold.

## Verification

The GitHub Actions run for commit `605667f536bb0a2f6a7b72fc3724d7d1ac91aac7` completed successfully:

- Scheduler/IPC unit tests, including mocked CR3 selection on each task switch.
- Kernel ELF and hybrid ISO build.
- QEMU BIOS boot, including `PREEMPTIVE_ADDRESS_SPACE_SWITCH_OK`.
- QEMU UEFI boot, including `PREEMPTIVE_ADDRESS_SPACE_SWITCH_OK`.
- ATA PIO disk test.
- PS/2 keyboard IRQ/QMP test.

Run: https://github.com/Turnesito130/E.D-OS/actions/runs/47672246827

## Still required before calling process isolation complete

- Run actual Ring 3 tasks under the preemptive scheduler, not only the current Ring 0 address-space-switch test and separate Ring 3 syscall smoke test.
- Give every user task a dedicated kernel stack and update TSS RSP0 on task switch.
- Add guarded user stacks, robust page-fault termination, and full user-pointer copy-in/copy-out paths for every syscall.
- Add safe address-space destruction and physical-page reclamation.
- Save/restore FPU/SSE state and implement SMP-aware scheduling and interrupt controllers.
- Expand hardware support beyond the currently tested legacy ATA PIO and PS/2 paths.

This milestone proves real CR3 changes and separate per-task mappings under QEMU. It does not claim complete production-grade process isolation or broad physical-hardware compatibility.
