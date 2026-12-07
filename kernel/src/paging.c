#include "paging.h"

#define PAGE_ENTRIES 512U
#define PAGE_SIZE 4096ULL
#define PAGE_HUGE 0x080ULL
#define USER_ADDRESS_MAX 0x00007fffffffffffULL
#define KERNEL_PML4_FIRST 256U
#define ALLOWED_FLAGS (EDOS_PAGE_PRESENT | EDOS_PAGE_WRITE | EDOS_PAGE_USER | \
                       EDOS_PAGE_PWT | EDOS_PAGE_PCD | EDOS_PAGE_GLOBAL | EDOS_PAGE_NX)

static int canonical_address(ed_u64 address) {
    ed_u64 upper = address >> 48;
    return ((address >> 47) & 1ULL) ? upper == 0xffffULL : upper == 0;
}

static ed_u64 *table_pointer(const edos_paging_space_t *space, ed_u64 entry) {
    if (!(entry & EDOS_PAGE_PRESENT) || (entry & PAGE_HUGE))
        return (ed_u64 *)0;
    return space->phys_to_virt(entry & EDOS_PAGE_ADDRESS_MASK, space->opaque);
}

static void clear_table(ed_u64 *table) {
    for (unsigned int i = 0; i < PAGE_ENTRIES; ++i) table[i] = 0;
}

int edos_paging_init(edos_paging_space_t *space,
                     edos_paging_alloc_fn alloc_page,
                     edos_paging_phys_to_virt_fn phys_to_virt,
                     void *opaque) {
    if (!space || !alloc_page || !phys_to_virt) return 0;
    space->initialized = 0;
    space->kernel_half_shared = 0;
    space->alloc_page = alloc_page;
    space->phys_to_virt = phys_to_virt;
    space->opaque = opaque;
    ed_u64 root = alloc_page(opaque);
    if (root == EDOS_PAGING_INVALID || (root & (PAGE_SIZE - 1ULL)) ||
        (root & ~EDOS_PAGE_ADDRESS_MASK)) return 0;
    ed_u64 *root_table = phys_to_virt(root, opaque);
    if (!root_table) return 0;
    clear_table(root_table);
    space->root_physical = root;
    space->initialized = 1;
    return 1;
}


int edos_paging_adopt(edos_paging_space_t *space, ed_u64 root_physical,
                      edos_paging_alloc_fn alloc_page,
                      edos_paging_phys_to_virt_fn phys_to_virt, void *opaque) {
    if (!space || !alloc_page || !phys_to_virt ||
        (root_physical & (PAGE_SIZE - 1ULL)) ||
        (root_physical & ~EDOS_PAGE_ADDRESS_MASK) ||
        !phys_to_virt(root_physical, opaque)) return 0;
    space->root_physical = root_physical;
    space->alloc_page = alloc_page;
    space->phys_to_virt = phys_to_virt;
    space->opaque = opaque;
    space->initialized = 1;
    space->kernel_half_shared = 0;
    return 1;
}

int edos_paging_create_user_space(edos_paging_space_t *user_space,
                                  const edos_paging_space_t *kernel_space) {
    if (!user_space || !kernel_space || user_space == kernel_space ||
        !kernel_space->initialized) return 0;
    if (!edos_paging_init(user_space, kernel_space->alloc_page,
                          kernel_space->phys_to_virt, kernel_space->opaque))
        return 0;
    ed_u64 *kernel_root = kernel_space->phys_to_virt(
        kernel_space->root_physical, kernel_space->opaque);
    ed_u64 *user_root = user_space->phys_to_virt(
        user_space->root_physical, user_space->opaque);
    if (!kernel_root || !user_root) {
        user_space->initialized = 0;
        return 0;
    }
    /* Upper-half mappings are shared, but supervisor-only at the PML4 boundary. */
    for (unsigned int i = KERNEL_PML4_FIRST; i < PAGE_ENTRIES; ++i)
        user_root[i] = kernel_root[i] & ~EDOS_PAGE_USER;
    user_space->kernel_half_shared = 1;
    return 1;
}

int edos_paging_find_unused_pml4(const edos_paging_space_t *space,
                                  ed_u64 *virtual_out) {
    if (!space || !space->initialized || !virtual_out) return 0;
    ed_u64 *root = space->phys_to_virt(space->root_physical, space->opaque);
    if (!root) return 0;
    /* Search canonical high-half slots, excluding the kernel's final slot. */
    for (unsigned int index = 256U; index < 511U; ++index) {
        if (!(root[index] & EDOS_PAGE_PRESENT)) {
            *virtual_out = 0xffff800000000000ULL |
                           ((ed_u64)index << 39);
            return 1;
        }
    }
    return 0;
}

static ed_u64 *ensure_child(edos_paging_space_t *space, ed_u64 *parent,
                            unsigned int index, int user, int writable) {
    ed_u64 entry = parent[index];
    if (entry & EDOS_PAGE_PRESENT) {
        if (entry & PAGE_HUGE) return (ed_u64 *)0;
        ed_u64 *child = table_pointer(space, entry);
        if (!child) return (ed_u64 *)0;
        /* Do not widen ancestor permissions until the child table is validated. */
        if (user) parent[index] |= EDOS_PAGE_USER;
        if (writable) parent[index] |= EDOS_PAGE_WRITE;
        return child;
    }
    ed_u64 physical = space->alloc_page(space->opaque);
    if (physical == EDOS_PAGING_INVALID || (physical & (PAGE_SIZE - 1ULL)) ||
        (physical & ~EDOS_PAGE_ADDRESS_MASK)) return (ed_u64 *)0;
    ed_u64 *child = space->phys_to_virt(physical, space->opaque);
    if (!child) return (ed_u64 *)0;
    clear_table(child);
    parent[index] = physical | EDOS_PAGE_PRESENT | EDOS_PAGE_WRITE |
                    (user ? EDOS_PAGE_USER : 0ULL);
    return child;
}

int edos_paging_map_4k(edos_paging_space_t *space, ed_u64 va,
                       ed_u64 pa, ed_u64 flags) {
    if (!space || !space->initialized || !canonical_address(va) ||
        (va & (PAGE_SIZE - 1ULL)) || (pa & (PAGE_SIZE - 1ULL)) ||
        (pa & ~EDOS_PAGE_ADDRESS_MASK) || !(flags & EDOS_PAGE_PRESENT) ||
        (flags & ~ALLOWED_FLAGS)) return 0;
    int user = (flags & EDOS_PAGE_USER) != 0;
    if ((user && va > USER_ADDRESS_MAX) ||
        (space->kernel_half_shared && va > USER_ADDRESS_MAX)) return 0;
    ed_u64 *table = space->phys_to_virt(space->root_physical, space->opaque);
    if (!table) return 0;
    const unsigned int indexes[3] = {
        (unsigned int)((va >> 39) & 0x1ffULL),
        (unsigned int)((va >> 30) & 0x1ffULL),
        (unsigned int)((va >> 21) & 0x1ffULL)
    };
    for (unsigned int level = 0; level < 3; ++level) {
        table = ensure_child(space, table, indexes[level], user,
                             (flags & EDOS_PAGE_WRITE) != 0);
        if (!table) return 0;
    }
    unsigned int leaf = (unsigned int)((va >> 12) & 0x1ffULL);
    if (table[leaf] & EDOS_PAGE_PRESENT) return 0;
    table[leaf] = pa | flags;
    return 1;
}

int edos_paging_translate(const edos_paging_space_t *space,
                          ed_u64 va, ed_u64 *physical_out, ed_u64 *flags_out) {
    if (!space || !space->initialized || !canonical_address(va) ||
        !physical_out) return 0;
    ed_u64 *table = space->phys_to_virt(space->root_physical, space->opaque);
    if (!table) return 0;
    const unsigned int indexes[4] = {
        (unsigned int)((va >> 39) & 0x1ffULL),
        (unsigned int)((va >> 30) & 0x1ffULL),
        (unsigned int)((va >> 21) & 0x1ffULL),
        (unsigned int)((va >> 12) & 0x1ffULL)
    };
    for (unsigned int level = 0; level < 3; ++level) {
        ed_u64 entry = table[indexes[level]];
        if (!(entry & EDOS_PAGE_PRESENT) || (entry & PAGE_HUGE)) return 0;
        table = table_pointer(space, entry);
        if (!table) return 0;
    }
    ed_u64 leaf = table[indexes[3]];
    if (!(leaf & EDOS_PAGE_PRESENT)) return 0;
    *physical_out = (leaf & EDOS_PAGE_ADDRESS_MASK) | (va & (PAGE_SIZE - 1ULL));
    if (flags_out) *flags_out = leaf & ~EDOS_PAGE_ADDRESS_MASK;
    return 1;
}

int edos_paging_unmap_4k(edos_paging_space_t *space, ed_u64 va,
                         ed_u64 *physical_out) {
    if (!space || !space->initialized || !canonical_address(va) ||
        (va & (PAGE_SIZE - 1ULL)) ||
        (space->kernel_half_shared && va > USER_ADDRESS_MAX)) return 0;
    ed_u64 *table = space->phys_to_virt(space->root_physical, space->opaque);
    if (!table) return 0;
    const unsigned int indexes[4] = {
        (unsigned int)((va >> 39) & 0x1ffULL),
        (unsigned int)((va >> 30) & 0x1ffULL),
        (unsigned int)((va >> 21) & 0x1ffULL),
        (unsigned int)((va >> 12) & 0x1ffULL)
    };
    for (unsigned int level = 0; level < 3; ++level) {
        ed_u64 entry = table[indexes[level]];
        if (!(entry & EDOS_PAGE_PRESENT) || (entry & PAGE_HUGE)) return 0;
        table = table_pointer(space, entry);
        if (!table) return 0;
    }
    ed_u64 *leaf = &table[indexes[3]];
    if (!(*leaf & EDOS_PAGE_PRESENT)) return 0;
    if (physical_out) *physical_out = *leaf & EDOS_PAGE_ADDRESS_MASK;
    *leaf = 0;
    return 1;
}


int edos_paging_copy_from_user(const edos_paging_space_t *space,
                               void *destination, ed_u64 source, ed_u64 length) {
    if (!space || !space->initialized) return 0;
    if (length == 0) return 1;
    if (!destination || !canonical_address(source) ||
        source > USER_ADDRESS_MAX || length - 1ULL > USER_ADDRESS_MAX - source)
        return 0;

    unsigned char *output = (unsigned char *)destination;
    ed_u64 copied = 0;
    while (copied < length) {
        ed_u64 address = source + copied;
        const unsigned int indexes[4] = {
            (unsigned int)((address >> 39) & 0x1ffULL),
            (unsigned int)((address >> 30) & 0x1ffULL),
            (unsigned int)((address >> 21) & 0x1ffULL),
            (unsigned int)((address >> 12) & 0x1ffULL)
        };
        ed_u64 *table = space->phys_to_virt(space->root_physical, space->opaque);
        if (!table) return 0;
        for (unsigned int level = 0; level < 3; ++level) {
            ed_u64 entry = table[indexes[level]];
            if (!(entry & EDOS_PAGE_PRESENT) || !(entry & EDOS_PAGE_USER) ||
                (entry & PAGE_HUGE)) return 0;
            table = table_pointer(space, entry);
            if (!table) return 0;
        }
        ed_u64 leaf = table[indexes[3]];
        if (!(leaf & EDOS_PAGE_PRESENT) || !(leaf & EDOS_PAGE_USER)) return 0;

        ed_u64 page_offset = address & (PAGE_SIZE - 1ULL);
        ed_u64 chunk = PAGE_SIZE - page_offset;
        if (chunk > length - copied) chunk = length - copied;
        ed_u64 physical_page = leaf & EDOS_PAGE_ADDRESS_MASK;
        unsigned char *input = (unsigned char *)space->phys_to_virt(
            physical_page, space->opaque);
        if (!input) return 0;
        for (ed_u64 i = 0; i < chunk; ++i)
            output[copied + i] = input[page_offset + i];
        copied += chunk;
    }
    return 1;
}


int edos_paging_copy_to_user(const edos_paging_space_t *space,
                             ed_u64 destination, const void *source,
                             ed_u64 length) {
    if (!space || !space->initialized) return 0;
    if (length == 0) return 1;
    if (!source || !canonical_address(destination) ||
        destination > USER_ADDRESS_MAX ||
        length - 1ULL > USER_ADDRESS_MAX - destination)
        return 0;

    /*
     * Validate the complete destination before changing user memory. This avoids
     * a partially written buffer when a later page is absent or read-only.
     */
    ed_u64 checked = 0;
    while (checked < length) {
        ed_u64 address = destination + checked;
        const unsigned int indexes[4] = {
            (unsigned int)((address >> 39) & 0x1ffULL),
            (unsigned int)((address >> 30) & 0x1ffULL),
            (unsigned int)((address >> 21) & 0x1ffULL),
            (unsigned int)((address >> 12) & 0x1ffULL)
        };
        ed_u64 *table = space->phys_to_virt(space->root_physical, space->opaque);
        if (!table) return 0;
        for (unsigned int level = 0; level < 3; ++level) {
            ed_u64 entry = table[indexes[level]];
            if (!(entry & EDOS_PAGE_PRESENT) ||
                !(entry & EDOS_PAGE_USER) ||
                !(entry & EDOS_PAGE_WRITE) ||
                (entry & PAGE_HUGE)) return 0;
            table = table_pointer(space, entry);
            if (!table) return 0;
        }
        ed_u64 leaf = table[indexes[3]];
        if (!(leaf & EDOS_PAGE_PRESENT) ||
            !(leaf & EDOS_PAGE_USER) ||
            !(leaf & EDOS_PAGE_WRITE)) return 0;
        ed_u64 chunk = PAGE_SIZE - (address & (PAGE_SIZE - 1ULL));
        if (chunk > length - checked) chunk = length - checked;
        if (!space->phys_to_virt(leaf & EDOS_PAGE_ADDRESS_MASK, space->opaque))
            return 0;
        checked += chunk;
    }

    const unsigned char *input = (const unsigned char *)source;
    ed_u64 copied = 0;
    while (copied < length) {
        ed_u64 address = destination + copied;
        const unsigned int indexes[4] = {
            (unsigned int)((address >> 39) & 0x1ffULL),
            (unsigned int)((address >> 30) & 0x1ffULL),
            (unsigned int)((address >> 21) & 0x1ffULL),
            (unsigned int)((address >> 12) & 0x1ffULL)
        };
        ed_u64 *table = space->phys_to_virt(space->root_physical, space->opaque);
        if (!table) return 0;
        for (unsigned int level = 0; level < 3; ++level) {
            table = table_pointer(space, table[indexes[level]]);
            if (!table) return 0;
        }
        ed_u64 leaf = table[indexes[3]];
        unsigned char *output = (unsigned char *)space->phys_to_virt(
            leaf & EDOS_PAGE_ADDRESS_MASK, space->opaque);
        if (!output) return 0;
        ed_u64 offset = address & (PAGE_SIZE - 1ULL);
        ed_u64 chunk = PAGE_SIZE - offset;
        if (chunk > length - copied) chunk = length - copied;
        for (ed_u64 i = 0; i < chunk; ++i)
            output[offset + i] = input[copied + i];
        copied += chunk;
    }
    return 1;
}


static int validate_private_table_tree(const edos_paging_space_t *space,
                                       ed_u64 *root) {
    for (unsigned int i = 0; i < 256U; ++i) {
        ed_u64 pml4e = root[i];
        if (!(pml4e & EDOS_PAGE_PRESENT)) continue;
        if (pml4e & PAGE_HUGE) return 0;
        ed_u64 *pdpt = table_pointer(space, pml4e);
        if (!pdpt) return 0;
        for (unsigned int j = 0; j < PAGE_ENTRIES; ++j) {
            ed_u64 pdpte = pdpt[j];
            if (!(pdpte & EDOS_PAGE_PRESENT)) continue;
            if (pdpte & PAGE_HUGE) return 0;
            ed_u64 *pd = table_pointer(space, pdpte);
            if (!pd) return 0;
            for (unsigned int k = 0; k < PAGE_ENTRIES; ++k) {
                ed_u64 pde = pd[k];
                if (!(pde & EDOS_PAGE_PRESENT)) continue;
                if (pde & PAGE_HUGE) return 0;
                if (!table_pointer(space, pde)) return 0;
            }
        }
    }
    return 1;
}

int edos_paging_release_user_tables(edos_paging_space_t *space,
                                    edos_paging_free_fn free_page, void *opaque) {
    if (!space || !space->initialized || !space->kernel_half_shared || !free_page)
        return 0;
    ed_u64 *root = space->phys_to_virt(space->root_physical, space->opaque);
    if (!root || !validate_private_table_tree(space, root)) return 0;

    for (unsigned int i = 0; i < 256U; ++i) {
        ed_u64 pml4e = root[i];
        if (!(pml4e & EDOS_PAGE_PRESENT)) continue;
        ed_u64 pdpt_physical = pml4e & EDOS_PAGE_ADDRESS_MASK;
        ed_u64 *pdpt = table_pointer(space, pml4e);
        for (unsigned int j = 0; j < PAGE_ENTRIES; ++j) {
            ed_u64 pdpte = pdpt[j];
            if (!(pdpte & EDOS_PAGE_PRESENT)) continue;
            ed_u64 pd_physical = pdpte & EDOS_PAGE_ADDRESS_MASK;
            ed_u64 *pd = table_pointer(space, pdpte);
            for (unsigned int k = 0; k < PAGE_ENTRIES; ++k) {
                ed_u64 pde = pd[k];
                if (!(pde & EDOS_PAGE_PRESENT)) continue;
                ed_u64 pt_physical = pde & EDOS_PAGE_ADDRESS_MASK;
                if (!free_page(pt_physical, opaque)) return 0;
            }
            if (!free_page(pd_physical, opaque)) return 0;
        }
        if (!free_page(pdpt_physical, opaque)) return 0;
        root[i] = 0;
    }

    ed_u64 root_physical = space->root_physical;
    space->root_physical = 0;
    space->initialized = 0;
    space->kernel_half_shared = 0;
    return free_page(root_physical, opaque);
}
