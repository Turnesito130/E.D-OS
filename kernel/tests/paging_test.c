#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "paging.h"

#define TEST_PAGES 32U
static ed_u64 pages[TEST_PAGES][512];
static unsigned int allocated;
static unsigned int freed_pages;
static ed_u64 alloc_page(void *opaque) {
    (void)opaque;
    if (allocated >= TEST_PAGES) return EDOS_PAGING_INVALID;
    return (ed_u64)(allocated++) * 4096ULL;
}
static int free_page(ed_u64 physical, void *opaque) {
    (void)opaque;
    if ((physical & 4095ULL) || physical / 4096ULL >= TEST_PAGES) return 0;
    ++freed_pages;
    return 1;
}
static ed_u64 *phys_to_virt(ed_u64 physical, void *opaque) {
    (void)opaque;
    if ((physical & 4095ULL) || physical / 4096ULL >= TEST_PAGES) return 0;
    return pages[physical / 4096ULL];
}
int main(void) {
    edos_paging_space_t space, user_space;
    ed_u64 translated = 0, flags = 0, unmapped = 0;
    assert(edos_paging_init(&space, alloc_page, phys_to_virt, 0));
    const ed_u64 va = 0xffff800000001000ULL;
    assert(edos_paging_map_4k(&space, va, 0x9000, EDOS_PAGE_PRESENT | EDOS_PAGE_WRITE));
    assert(edos_paging_translate(&space, va + 0x123, &translated, &flags));
    assert(translated == 0x9123);
    assert((flags & (EDOS_PAGE_PRESENT | EDOS_PAGE_WRITE)) ==
           (EDOS_PAGE_PRESENT | EDOS_PAGE_WRITE));
    assert(!edos_paging_map_4k(&space, va, 0x3000, EDOS_PAGE_PRESENT));
    assert(!edos_paging_map_4k(&space, 0x0000800000000000ULL, 0x3000, EDOS_PAGE_PRESENT));
    assert(!edos_paging_map_4k(&space, va + 1, 0x3000, EDOS_PAGE_PRESENT));
    assert(!edos_paging_map_4k(&space, va + 0x1000, 0x3000, 0));
    unsigned int allocated_before_user_high_map = allocated;
    assert(!edos_paging_map_4k(&space, 0xffff800000002000ULL, 0xa000,
                               EDOS_PAGE_PRESENT | EDOS_PAGE_USER));
    assert(allocated == allocated_before_user_high_map);
    /* A user address space has a private lower half and supervisor-only shared kernel half. */
    assert(edos_paging_create_user_space(&user_space, &space));
    assert(user_space.root_physical != space.root_physical);
    assert(user_space.kernel_half_shared);
    assert(edos_paging_translate(&user_space, va, &translated, &flags));
    assert(translated == 0x9000);
    assert(!(pages[user_space.root_physical / 4096ULL][256] & EDOS_PAGE_USER));
    const ed_u64 user_va = 0x0000000040000000ULL;
    assert(!edos_paging_translate(&user_space, user_va, &translated, 0));
    assert(!edos_paging_map_4k(&user_space, va + 0x1000, 0xc000,
                               EDOS_PAGE_PRESENT | EDOS_PAGE_WRITE));
    assert(!edos_paging_unmap_4k(&user_space, va, &unmapped));
    assert(edos_paging_translate(&space, va, &translated, 0) && translated == 0x9000);
    assert(edos_paging_map_4k(&user_space, user_va, 0xb000,
                              EDOS_PAGE_PRESENT | EDOS_PAGE_USER | EDOS_PAGE_WRITE));
    assert(edos_paging_translate(&user_space, user_va, &translated, &flags));
    assert(translated == 0xb000 && (flags & EDOS_PAGE_USER));
    const char user_message[] = "user-copy-cross-page";
    for (unsigned int i = 0; i < sizeof(user_message) - 1U; ++i) {
        unsigned int absolute = 4090U + i;
        unsigned int page_index = absolute / 4096U;
        unsigned int page_offset = absolute % 4096U;
        ((unsigned char*)pages[11U + page_index])[page_offset] = (unsigned char)user_message[i];
    }
    assert(edos_paging_map_4k(&user_space, user_va + 4096ULL, 0xc000,
                              EDOS_PAGE_PRESENT | EDOS_PAGE_USER | EDOS_PAGE_WRITE));
    assert(edos_paging_map_4k(&user_space, user_va + 8192ULL, 0xd000,
                              EDOS_PAGE_PRESENT | EDOS_PAGE_USER));
    char copied_message[sizeof(user_message)] = {0};
    assert(edos_paging_copy_from_user(&user_space, copied_message,
                                      user_va + 4090ULL, sizeof(user_message) - 1U));
    assert(memcmp(copied_message, user_message, sizeof(user_message) - 1U) == 0);
    const char kernel_message[] = "kernel-to-user-write";
    assert(edos_paging_copy_to_user(&user_space, user_va + 4090ULL,
                                    kernel_message, sizeof(kernel_message) - 1U));
    assert(memcmp((unsigned char *)pages[11] + 4090U, kernel_message, 6U) == 0);
    assert(memcmp((unsigned char *)pages[12],
                  kernel_message + 6U, sizeof(kernel_message) - 1U - 6U) == 0);
    unsigned char readonly_before = ((unsigned char *)pages[13])[0];
    assert(!edos_paging_copy_to_user(&user_space, user_va + 8192ULL,
                                     kernel_message, 1U));
    assert(((unsigned char *)pages[13])[0] == readonly_before);
    assert(!edos_paging_copy_to_user(&user_space, va, kernel_message, 1U));
    unsigned char long_kernel_message[4103];
    memset(long_kernel_message, 0x5a, sizeof(long_kernel_message));
    assert(!edos_paging_copy_to_user(&user_space, user_va + 4090ULL,
                                     long_kernel_message, sizeof(long_kernel_message)));
    /* A rejected multi-page copy must not modify its writable prefix. */
    assert(memcmp((unsigned char *)pages[11] + 4090U, kernel_message, 6U) == 0);
    assert(memcmp((unsigned char *)pages[12], kernel_message + 6U,
                  sizeof(kernel_message) - 1U - 6U) == 0);

    assert(!edos_paging_copy_from_user(&user_space, copied_message, va,
                                       sizeof(user_message) - 1U));
    assert(!edos_paging_translate(&space, user_va, &translated, 0));
    assert(edos_paging_unmap_4k(&user_space, user_va + 8192ULL, &unmapped));
    assert(unmapped == 0xd000);
    assert(edos_paging_unmap_4k(&user_space, user_va + 4096ULL, &unmapped));
    assert(unmapped == 0xc000);
    assert(edos_paging_unmap_4k(&user_space, user_va, &unmapped));
    assert(unmapped == 0xb000);
    assert(edos_paging_release_user_tables(&user_space, free_page, 0));
    assert(freed_pages == 4U);
    assert(!user_space.initialized && user_space.root_physical == 0);
    assert(!edos_paging_translate(&user_space, user_va, &translated, 0));
    assert(edos_paging_translate(&space, va, &translated, 0) && translated == 0x9000);
    assert(edos_paging_unmap_4k(&space, va, &unmapped));
    assert(unmapped == 0x9000);
    assert(!edos_paging_translate(&space, va, &translated, 0));
    assert(!edos_paging_unmap_4k(&space, va, 0));
    edos_paging_space_t adopted;
    assert(edos_paging_adopt(&adopted, space.root_physical, alloc_page, phys_to_virt, 0));
    ed_u64 unused_va = 0;
    assert(edos_paging_find_unused_pml4(&adopted, &unused_va));
    assert(((unused_va >> 39) & 0x1ffULL) == 257ULL);
    puts("PAGING_TESTS_OK");
    return 0;
}
