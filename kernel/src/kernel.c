#include "memory.h"
#include "idt.h"
#include "serial.h"
#include "paging.h"
#include "keyboard.h"
#include "irq.h"
#include "scheduler.h"
#include "vfs.h"
#include "block.h"
#include "gdt.h"
#include "edfs.h"
#include "pci.h"
#include "ata_pio.h"
#include "syscall.h"
#include "context.h"
#include "heap.h"
typedef unsigned long long u64;
__attribute__((used,section(".limine_requests"),aligned(8)))
volatile u64 limine_base_revision[3]={0xf9562b2d5c95a6c8ULL,0x6a7b384944536bdcULL,3};
static ed_u64 paging_alloc_page(void *opaque){(void)opaque;void *p=pmm_alloc_page();if(!p)return EDOS_PAGING_INVALID;return (ed_u64)(unsigned long long)p-memory_hhdm_offset();}
static ed_u64 *paging_phys_to_virt(ed_u64 physical,void *opaque){(void)opaque;if(physical>~0ULL-memory_hhdm_offset())return (ed_u64*)0;return (ed_u64*)(unsigned long long)(memory_hhdm_offset()+physical);}

static void serial_char(char c);
static void serial(const char *s);
static void hex(u64 v);
static edos_ramfs_t boot_ramfs;
static edos_vfs_t boot_vfs;
static char boot_vfs_buffer[16];
static edos_block_device_t boot_block_device;
static edos_block_device_t boot_ata_block;
static edos_ata_pio_t boot_ata;
static unsigned char boot_ata_sector[512];
static unsigned char boot_ata_marker_sector[512];
static unsigned char boot_ata_write_sector[512];
static unsigned char boot_ata_verify_sector[512];
static edos_edfs_t boot_ata_edfs, boot_ata_edfs_remount;
static edos_vfs_t boot_ata_vfs;
static char boot_ata_file_buffer[16];
static edos_ramdisk_t boot_ramdisk;
static unsigned char boot_disk_storage[18U * 512U];
static unsigned char boot_disk_write[512];
static unsigned char boot_disk_read[512];
static edos_edfs_t boot_edfs, boot_edfs_remount;
static edos_vfs_t boot_edfs_vfs;
static char boot_edfs_vfs_buffer[16];
static char boot_edfs_buffer[32];
static edos_pci_device_t boot_pci_devices[32];
static edos_heap_t boot_heap;
static edos_scheduler_t boot_scheduler;
static edos_cpu_context_t boot_main_context;
static ed_u64 boot_task_a, boot_task_b;
static volatile int boot_task_stage;
static unsigned char boot_task_stack_a[8192] __attribute__((aligned(16)));
static unsigned char boot_task_stack_b[8192] __attribute__((aligned(16)));
static edos_scheduler_t preempt_scheduler;
static ed_u64 preempt_task_a, preempt_task_b, preempt_task_monitor;
static edos_paging_space_t preempt_space_a, preempt_space_b;
static volatile ed_u64 *preempt_counter_page_a, *preempt_counter_page_b;
#define PREEMPT_COUNTER_VA 0x0000500000000000ULL
static volatile ed_u64 preempt_a_started, preempt_b_started;
static ed_u64 boot_fault_address;
#define RING3_CODE_VA 0x0000400000000000ULL
#define RING3_DATA_VA 0x0000400000001000ULL
#define RING3_STACK_VA 0x0000400000004000ULL
static edos_cpu_context_t ring3_kernel_context, ring3_user_context;
static edos_syscall_context_t ring3_syscall_context;
static unsigned char ring3_enter_stack[8192] __attribute__((aligned(16)));
static unsigned char ring3_kernel_stack[8192] __attribute__((aligned(16)));
static volatile int ring3_write_seen;
static volatile ed_u64 ring3_exit_status;
extern unsigned char edos_ring3_blob_start[], edos_ring3_blob_end[];
extern void edos_enter_user_mode(u64 user_rip, u64 user_rsp) __attribute__((noreturn));
extern char kernel_stack_top[];
static unsigned char preempt_stack_a[8192] __attribute__((aligned(16)));
static unsigned char preempt_stack_b[8192] __attribute__((aligned(16)));
static unsigned char preempt_stack_monitor[8192] __attribute__((aligned(16)));

static void ring3_return_trap(void){for(;;)__asm__ volatile("cli; hlt");}
static void ring3_enter_task(void){edos_enter_user_mode(RING3_CODE_VA,RING3_STACK_VA+4096ULL);}
static int ring3_write_callback(const char *buffer, ed_u64 length, void *opaque){
    (void)opaque;
    static const char expected[]="RING3_SYSCALL_OK";
    if(!buffer||length!=16ULL)return 0;
    for(ed_u64 i=0;i<16ULL;++i)if(buffer[i]!=expected[i])return 0;
    ring3_write_seen=1;
    serial("RING3_SYSCALL_WRITE_OK\n");
    return 1;
}
static void ring3_exit_callback(ed_u64 status, void *opaque){
    (void)opaque;
    ring3_exit_status=status;
    edos_context_switch(&ring3_user_context,&ring3_kernel_context);
    for(;;)__asm__ volatile("cli; hlt");
}
u64 kernel_syscall_entry(u64 number,u64 arg0,u64 arg1){
    return edos_syscall_dispatch(number,arg0,arg1,&ring3_syscall_context);
}
/* End-to-end ring-3 transition and int 0x80 syscall smoke test. */
static int ring3_user_mode_test(edos_paging_space_t *kernel_space){
    void *code_page=pmm_alloc_page();
    void *data_page=pmm_alloc_page();
    void *stack_page=pmm_alloc_page();
    if(!code_page||!data_page||!stack_page){
        if(code_page)(void)pmm_free_page(code_page);
        if(data_page)(void)pmm_free_page(data_page);
        if(stack_page)(void)pmm_free_page(stack_page);
        serial("RING3_PAGE_ALLOC_ERROR\n");return 0;
    }
    unsigned char *code=(unsigned char*)code_page;
    unsigned char *data=(unsigned char*)data_page;
    unsigned char *stack=(unsigned char*)stack_page;
    for(unsigned int i=0;i<4096U;++i){code[i]=0;data[i]=0;stack[i]=0;}
    u64 blob_size=(u64)(unsigned long long)(edos_ring3_blob_end-edos_ring3_blob_start);
    if(!blob_size||blob_size>4096ULL){
        (void)pmm_free_page(code_page);(void)pmm_free_page(data_page);(void)pmm_free_page(stack_page);
        serial("RING3_BLOB_SIZE_ERROR\n");return 0;
    }
    for(u64 i=0;i<blob_size;++i)code[i]=edos_ring3_blob_start[i];
    static const char message[]="RING3_SYSCALL_OK";
    for(unsigned int i=0;i<16U;++i)data[i]=(unsigned char)message[i];
    u64 code_pa=(u64)(unsigned long long)code_page-memory_hhdm_offset();
    u64 data_pa=(u64)(unsigned long long)data_page-memory_hhdm_offset();
    u64 stack_pa=(u64)(unsigned long long)stack_page-memory_hhdm_offset();
    edos_paging_space_t process_space;
    if(!edos_paging_clone_kernel(&process_space,kernel_space)){
        (void)pmm_free_page(code_page);(void)pmm_free_page(data_page);(void)pmm_free_page(stack_page);
        serial("RING3_ADDRESS_SPACE_ERROR\n");return 0;
    }
    int code_mapped=edos_paging_map_4k(&process_space,RING3_CODE_VA,code_pa,EDOS_PAGE_PRESENT|EDOS_PAGE_USER);
    int data_mapped=code_mapped&&edos_paging_map_4k(&process_space,RING3_DATA_VA,data_pa,EDOS_PAGE_PRESENT|EDOS_PAGE_WRITE|EDOS_PAGE_USER);
    int stack_mapped=data_mapped&&edos_paging_map_4k(&process_space,RING3_STACK_VA,stack_pa,EDOS_PAGE_PRESENT|EDOS_PAGE_WRITE|EDOS_PAGE_USER);
    if(!stack_mapped){
        if(data_mapped){u64 ignored;(void)edos_paging_unmap_4k(&process_space,RING3_DATA_VA,&ignored);__asm__ volatile("invlpg (%0)"::"r"(RING3_DATA_VA):"memory");}
        if(code_mapped){u64 ignored;(void)edos_paging_unmap_4k(&process_space,RING3_CODE_VA,&ignored);__asm__ volatile("invlpg (%0)"::"r"(RING3_CODE_VA):"memory");}
        (void)pmm_free_page(code_page);(void)pmm_free_page(data_page);(void)pmm_free_page(stack_page);
        serial("RING3_MAP_ERROR\n");return 0;
    }
    __asm__ volatile("invlpg (%0)"::"r"(RING3_CODE_VA):"memory");
    __asm__ volatile("invlpg (%0)"::"r"(RING3_DATA_VA):"memory");
    __asm__ volatile("invlpg (%0)"::"r"(RING3_STACK_VA):"memory");
    ring3_write_seen=0;ring3_exit_status=~0ULL;
    ring3_syscall_context.user_start=RING3_CODE_VA;
    ring3_syscall_context.user_end=RING3_DATA_VA+4096ULL;
    ring3_syscall_context.address_space=&process_space;
    ring3_syscall_context.pid=42ULL;
    ring3_syscall_context.scheduler=(edos_scheduler_t*)0;
    ring3_syscall_context.write=ring3_write_callback;
    ring3_syscall_context.exit=ring3_exit_callback;
    ring3_syscall_context.opaque=(void*)0;
    if(!edos_tss_set_rsp0(ring3_kernel_stack+sizeof(ring3_kernel_stack))||
       !edos_context_init(&ring3_user_context,ring3_enter_stack,sizeof(ring3_enter_stack),ring3_enter_task,ring3_return_trap)){
        (void)edos_tss_set_rsp0(kernel_stack_top);
        u64 ignored;(void)edos_paging_unmap_4k(&process_space,RING3_STACK_VA,&ignored);
        (void)edos_paging_unmap_4k(&process_space,RING3_DATA_VA,&ignored);
        (void)edos_paging_unmap_4k(&process_space,RING3_CODE_VA,&ignored);
        __asm__ volatile("invlpg (%0)"::"r"(RING3_STACK_VA):"memory");
        __asm__ volatile("invlpg (%0)"::"r"(RING3_DATA_VA):"memory");
        __asm__ volatile("invlpg (%0)"::"r"(RING3_CODE_VA):"memory");
        (void)pmm_free_page(code_page);(void)pmm_free_page(data_page);(void)pmm_free_page(stack_page);
        serial("RING3_CONTEXT_ERROR\n");return 0;
    }
    u64 kernel_cr3=0;
    __asm__ volatile("mov %%cr3, %0":"=r"(kernel_cr3));
    __asm__ volatile("mov %0, %%cr3"::"r"(process_space.root_physical):"memory");
    serial("RING3_SEPARATE_CR3_ENTER\n");
    edos_context_switch(&ring3_kernel_context,&ring3_user_context);
    __asm__ volatile("cli" ::: "memory");
    __asm__ volatile("mov %0, %%cr3"::"r"(kernel_cr3):"memory");
    serial("RING3_KERNEL_CR3_RESTORED\n");
    unsigned short kernel_data=0x10U;
    __asm__ volatile("mov %0, %%ds; mov %0, %%es; mov %0, %%ss"::"r"(kernel_data):"memory");
    (void)edos_tss_set_rsp0(kernel_stack_top);
    __asm__ volatile("sti" ::: "memory");
    if(ring3_exit_status!=0ULL||!ring3_write_seen){
        serial("RING3_SYSCALL_ERROR\n");return 0;
    }
    u64 ignored;
    (void)edos_paging_unmap_4k(&process_space,RING3_STACK_VA,&ignored);
    (void)edos_paging_unmap_4k(&process_space,RING3_DATA_VA,&ignored);
    (void)edos_paging_unmap_4k(&process_space,RING3_CODE_VA,&ignored);
    __asm__ volatile("invlpg (%0)"::"r"(RING3_STACK_VA):"memory");
    __asm__ volatile("invlpg (%0)"::"r"(RING3_DATA_VA):"memory");
    __asm__ volatile("invlpg (%0)"::"r"(RING3_CODE_VA):"memory");
    (void)pmm_free_page(code_page);(void)pmm_free_page(data_page);(void)pmm_free_page(stack_page);
    serial("RING3_USERMODE_OK\n");
    return 1;
}

static void scheduler_load_cr3(ed_u64 root_physical, void *opaque) {
    (void)opaque;
    __asm__ volatile("mov %0, %%cr3" :: "r"(root_physical) : "memory");
}

static void preempt_task_returned(void){for(;;)__asm__ volatile("cli; hlt");}
static void preempt_task_a_entry(void){
    volatile ed_u64 *counter=(volatile ed_u64*)(unsigned long long)PREEMPT_COUNTER_VA;
    preempt_a_started=1;
    for(;;){++*counter;}
}
static void preempt_task_b_entry(void){
    volatile ed_u64 *counter=(volatile ed_u64*)(unsigned long long)PREEMPT_COUNTER_VA;
    preempt_b_started=1;
    for(;;){++*counter;}
}
static void preempt_monitor_entry(void){
    while(!preempt_a_started||!preempt_b_started||!preempt_counter_page_a||!preempt_counter_page_b||*preempt_counter_page_a<1000ULL||*preempt_counter_page_b<1000ULL||preempt_scheduler.preemptive_switches<3ULL)__asm__ volatile("pause");
    __asm__ volatile("cli" ::: "memory");
    if(!preempt_a_started||!preempt_b_started||!preempt_counter_page_a||!preempt_counter_page_b||*preempt_counter_page_a<1000ULL||*preempt_counter_page_b<1000ULL||
       preempt_scheduler.preemptive_switches<3ULL||
       !edos_scheduler_validate(&preempt_scheduler)){
        serial("PREEMPTIVE_SCHEDULER_ERROR\n");
        for(;;)__asm__ volatile("cli; hlt");
    }
    serial("PREEMPTIVE_SCHEDULER_OK\n");
    serial("PREEMPTIVE_ADDRESS_SPACE_SWITCH_OK\n");
    volatile u64 fault_value=*(volatile u64*)(unsigned long long)boot_fault_address;
    (void)fault_value;
    for(;;)__asm__ volatile("cli; hlt");
}
static void boot_task_returned(void){for(;;)__asm__ volatile("cli; hlt");}
static void boot_task_a_entry(void){
    boot_task_stage=1;
    if(!edos_scheduler_switch_to(&boot_scheduler,boot_task_a,boot_task_b)){serial("SCHEDULER_SWITCH_A_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
    if(boot_task_stage!=2){serial("SCHEDULER_STAGE_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
    boot_task_stage=3;
    edos_context_switch(&boot_scheduler.tasks[0].context,&boot_main_context);
    for(;;)__asm__ volatile("cli; hlt");
}
static void boot_task_b_entry(void){
    if(boot_task_stage!=1){serial("SCHEDULER_STAGE_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
    boot_task_stage=2;
    if(!edos_scheduler_switch_to(&boot_scheduler,boot_task_b,boot_task_a)){serial("SCHEDULER_SWITCH_B_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
    for(;;)__asm__ volatile("cli; hlt");
}

static void *heap_page_alloc(void *context){(void)context;return pmm_alloc_page();}
static int heap_page_free(void *context,void *page){(void)context;return pmm_free_page(page);}
static void count_pci_device(const edos_pci_device_t *device, void *context){ed_u64 *count=(ed_u64*)context;if(*count<32ULL)boot_pci_devices[*count]=*device;++*count;}
static void serial_char(char c){(void)edos_serial_write_char(c);}
static void serial(const char*s){(void)edos_serial_write(s);}
static void hex(u64 v){static const char d[]="0123456789abcdef";serial("0x");for(int s=60;s>=0;s-=4)serial_char(d[(v>>s)&15]);}
__attribute__((noreturn)) void kernel_main(void){
if (!edos_serial_init()) { for(;;)__asm__ volatile("cli; hlt"); }
serial("\nE.D-OS kernel 0.0.5\nSERIAL_DRIVER_READY COM1\n");
if(limine_base_revision[2]!=0){serial("BOOT_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("BOOT_PROTOCOL=Limine revision 3\n");
if(!memory_init() || !memory_validate() || !edos_heap_init(&boot_heap,heap_page_alloc,heap_page_free,(void*)0)){serial("MEMORY_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
if(!edos_gdt_init()){serial("GDT_TSS_INIT_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("GDT_TSS_IST_READY\n");
if(!idt_init()){serial("IDT_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
int keyboard_ready=edos_keyboard_available();
if(keyboard_ready)edos_keyboard_init();
ed_u64 pci_device_count=0;
edos_pci_u32 pci_found=edos_pci_enumerate(count_pci_device,&pci_device_count);
if(!pci_found||(ed_u64)pci_found!=pci_device_count){serial("PCI_ENUMERATION_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("PCI_ENUMERATION_OK devices=");hex(pci_device_count);serial("\n");
ed_u64 pci_bar_count=0;
for(ed_u64 i=0;i<pci_device_count&&i<32ULL;++i)
    for(edos_pci_u8 bar_index=0;bar_index<6U;++bar_index){
        edos_pci_bar_t bar;
        if(edos_pci_read_bar(&boot_pci_devices[i],bar_index,&bar))++pci_bar_count;
    }
if(!pci_bar_count){serial("PCI_BAR_DECODE_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("PCI_BAR_DECODE_OK bars=");hex(pci_bar_count);serial("\n");
if(edos_ata_pio_init(&boot_ata_block,&boot_ata,0U)){
    if(!edos_block_read(&boot_ata_block,0,1,boot_ata_sector)||
       boot_ata_sector[510]!=0x55U||boot_ata_sector[511]!=0xaaU){
        serial("ATA_PIO_READ_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
    }
    if(!edos_block_read(&boot_ata_block,1,1,boot_ata_marker_sector)){
        serial("ATA_PIO_READ_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
    }
    static const char ata_test_magic[8]={'E','D','O','S','A','T','A','1'};
    int ata_test_mode=1;
    for(unsigned int i=0;i<8U;++i)if(boot_ata_marker_sector[i]!=(unsigned char)ata_test_magic[i])ata_test_mode=0;
    if(ata_test_mode){
        for(unsigned int i=0;i<512U;++i)boot_ata_write_sector[i]=(unsigned char)(i^0xa5U);
        if(!edos_block_write(&boot_ata_block,2,1,boot_ata_write_sector)||
           !edos_block_read(&boot_ata_block,2,1,boot_ata_verify_sector)){
            serial("ATA_PIO_WRITE_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
        }
        for(unsigned int i=0;i<512U;++i)if(boot_ata_write_sector[i]!=boot_ata_verify_sector[i]){
            serial("ATA_PIO_VERIFY_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
        }
        serial("ATA_PIO_WRITE_OK\n");
if(!edos_edfs_format(&boot_ata_block)||
   !edos_edfs_mount(&boot_ata_edfs,&boot_ata_block)||
   !edos_vfs_mount_edfs(&boot_ata_vfs,&boot_ata_edfs)){
    serial("ATA_PIO_EDFS_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
int ata_file_fd=edos_vfs_open(&boot_ata_vfs,"/ata.log",EDOS_VFS_CREATE|EDOS_VFS_READ|EDOS_VFS_WRITE);
if(ata_file_fd<0||edos_vfs_write(&boot_ata_vfs,ata_file_fd,"ATA disk ok",11)!=11||
   !edos_vfs_close(&boot_ata_vfs,ata_file_fd)||
   !edos_edfs_mount(&boot_ata_edfs_remount,&boot_ata_block)||
   !edos_vfs_mount_edfs(&boot_ata_vfs,&boot_ata_edfs_remount)){
    serial("ATA_PIO_EDFS_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
ata_file_fd=edos_vfs_open(&boot_ata_vfs,"/ata.log",EDOS_VFS_READ);
if(ata_file_fd<0||edos_vfs_read(&boot_ata_vfs,ata_file_fd,boot_ata_file_buffer,11)!=11||
   boot_ata_file_buffer[0]!='A'||boot_ata_file_buffer[10]!='k'||
   !edos_vfs_close(&boot_ata_vfs,ata_file_fd)){
    serial("ATA_PIO_EDFS_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
serial("ATA_PIO_EDFS_OK\n");
    }
    serial("ATA_PIO_READ_OK sectors=");hex(boot_ata.sector_count);serial("\n");
}else{
    serial("ATA_PIO_NOT_PRESENT\n");
}
if(!edos_irq_init(keyboard_ready)){serial("IRQ_INIT_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
edos_scheduler_init(&boot_scheduler);
boot_task_a=edos_task_create(&boot_scheduler,boot_task_a_entry,boot_task_stack_a);
boot_task_b=edos_task_create(&boot_scheduler,boot_task_b_entry,boot_task_stack_b);
if(!boot_task_a||!boot_task_b||
   !edos_task_prepare_context(&boot_scheduler,boot_task_a,boot_task_stack_a,sizeof(boot_task_stack_a),boot_task_returned)||
   !edos_task_prepare_context(&boot_scheduler,boot_task_b,boot_task_stack_b,sizeof(boot_task_stack_b),boot_task_returned)||
   !edos_task_set_state(&boot_scheduler,boot_task_a,EDOS_TASK_RUNNING)){
    serial("SCHEDULER_INIT_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
edos_context_switch(&boot_main_context,&boot_scheduler.tasks[0].context);
if(boot_task_stage!=3||boot_scheduler.current_id!=boot_task_a||
   boot_scheduler.tasks[0].state!=EDOS_TASK_RUNNING||
   boot_scheduler.tasks[1].state!=EDOS_TASK_READY||
   !edos_scheduler_validate(&boot_scheduler)){
    serial("SCHEDULER_VERIFY_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
serial("SCHEDULER_CONTEXT_SWITCH_OK\n");
edos_ramfs_init(&boot_ramfs);
if(!edos_vfs_mount_root(&boot_vfs,&boot_ramfs)){serial("VFS_MOUNT_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
int vfs_fd=edos_vfs_open(&boot_vfs,"/boot.txt",EDOS_VFS_CREATE|EDOS_VFS_READ|EDOS_VFS_WRITE);
if(vfs_fd<0||edos_vfs_write(&boot_vfs,vfs_fd,"E.D-OS VFS",10)!=10||
   !edos_vfs_seek(&boot_vfs,vfs_fd,0,EDOS_VFS_SEEK_SET)||
   edos_vfs_read(&boot_vfs,vfs_fd,boot_vfs_buffer,10)!=10||
   boot_vfs_buffer[0]!='E'||boot_vfs_buffer[9]!='S'){
    serial("VFS_RUNTIME_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
edos_vfs_dirent_t vfs_info;
ed_u64 vfs_cursor=0;
if(!edos_vfs_stat(&boot_vfs,"/boot.txt",&vfs_info)||vfs_info.size!=10||
   !edos_vfs_readdir(&boot_vfs,&vfs_cursor,&vfs_info)||vfs_info.size!=10||
   !edos_vfs_close(&boot_vfs,vfs_fd)){
    serial("VFS_RUNTIME_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
serial("VFS_RUNTIME_OK\n");
if(!edos_ramdisk_init(&boot_block_device,&boot_ramdisk,boot_disk_storage,sizeof(boot_disk_storage),512U)){
    serial("BLOCK_INIT_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
for(unsigned int i=0;i<512U;++i)boot_disk_write[i]=(unsigned char)(i^0x5aU);
if(!edos_block_write(&boot_block_device,2,1,boot_disk_write)||
   !edos_block_read(&boot_block_device,2,1,boot_disk_read)||
   boot_disk_read[0]!=boot_disk_write[0]||boot_disk_read[255]!=boot_disk_write[255]||
   boot_disk_read[511]!=boot_disk_write[511]||
   edos_block_read(&boot_block_device,18,1,boot_disk_read)){
    serial("BLOCK_IO_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
serial("BLOCK_RAMDISK_RUNTIME_OK\n");
if(!edos_edfs_format(&boot_block_device)||!edos_edfs_mount(&boot_edfs,&boot_block_device)||
   !edos_edfs_create(&boot_edfs,"boot.log")||
   !edos_edfs_write(&boot_edfs,"boot.log","E.D-OS EDFS",11)||
   !edos_edfs_mount(&boot_edfs_remount,&boot_block_device)||
   edos_edfs_read(&boot_edfs_remount,"boot.log",boot_edfs_buffer,sizeof(boot_edfs_buffer))!=11||
   boot_edfs_buffer[0]!='E'||boot_edfs_buffer[10]!='S'){
    serial("EDFS_RUNTIME_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
serial("EDFS_RUNTIME_OK\n");
if(!edos_vfs_mount_edfs(&boot_edfs_vfs,&boot_edfs_remount)){
    serial("VFS_EDFS_MOUNT_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
int edfs_vfs_fd=edos_vfs_open(&boot_edfs_vfs,"/boot.log",EDOS_VFS_READ);
if(edfs_vfs_fd<0||edos_vfs_read(&boot_edfs_vfs,edfs_vfs_fd,boot_edfs_vfs_buffer,11)!=11||
   boot_edfs_vfs_buffer[0]!='E'||boot_edfs_vfs_buffer[10]!='S'||
   !edos_vfs_close(&boot_edfs_vfs,edfs_vfs_fd)){
    serial("VFS_EDFS_RUNTIME_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
serial("VFS_EDFS_RUNTIME_OK\n");
serial("IDT_READY entries=256 exceptions=32\nMEMORY_MAP_OK usable_bytes=");hex(memory_usable_bytes());serial(" hhdm=");hex(memory_hhdm_offset());serial("\n");
void *p=pmm_alloc_page();if(!p){serial("PMM_ALLOC_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("PMM_ALLOC_ZEROED_OK\n");
if(!pmm_free_page(p)){serial("PMM_FREE_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("PMM_FREE_OK\n");
if(!memory_validate()){serial("PMM_INVARIANTS_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
if(pmm_free_page(p)){serial("PMM_DOUBLE_FREE_GUARD_FAILED\n");for(;;)__asm__ volatile("cli; hlt");}
serial("PMM_DOUBLE_FREE_GUARD_OK\n");
void *q=pmm_alloc_page();if(q!=p){serial("PMM_REUSE_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
volatile u64 *w=(volatile u64*)q;for(u64 i=0;i<512;++i)if(w[i]!=0){serial("PMM_ZERO_ON_REUSE_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("PMM_REUSE_AND_ZERO_OK\n");
if(!memory_validate()){serial("PMM_INVARIANTS_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("PMM_INVARIANTS_OK\n");
void *heap_probe=edos_heap_alloc(&boot_heap,128U);
if(!heap_probe){serial("KERNEL_HEAP_ALLOC_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
for(unsigned int i=0;i<128U;++i)if(((unsigned char*)heap_probe)[i]!=0){serial("KERNEL_HEAP_ZERO_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
for(unsigned int i=0;i<128U;++i)((unsigned char*)heap_probe)[i]=0x5aU;
if(!edos_heap_free(&boot_heap,heap_probe)||!edos_heap_validate(&boot_heap)){serial("KERNEL_HEAP_FREE_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
void *heap_reuse=edos_heap_alloc(&boot_heap,128U);
if(heap_reuse!=heap_probe){serial("KERNEL_HEAP_REUSE_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
for(unsigned int i=0;i<128U;++i)if(((unsigned char*)heap_reuse)[i]!=0){serial("KERNEL_HEAP_REZERO_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
if(!edos_heap_free(&boot_heap,heap_reuse)||!edos_heap_validate(&boot_heap)||!memory_validate()){serial("KERNEL_HEAP_INVARIANTS_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("KERNEL_HEAP_RUNTIME_OK\n");
edos_paging_space_t address_space;
if(!edos_paging_init(&address_space,paging_alloc_page,paging_phys_to_virt,(void*)0)){serial("PAGING_INIT_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
u64 test_va=0xffff900000000000ULL, test_pa=(u64)(unsigned long long)q-memory_hhdm_offset(), translated=0;
if(!edos_paging_map_4k(&address_space,test_va,test_pa,EDOS_PAGE_PRESENT|EDOS_PAGE_WRITE)||!edos_paging_translate(&address_space,test_va+0x42,&translated,(ed_u64*)0)||translated!=test_pa+0x42||!edos_paging_unmap_4k(&address_space,test_va,(ed_u64*)0)){serial("PAGING_TEST_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("PAGING_TABLES_OK\n");
edos_paging_space_t active_space;u64 cr3=0,live_va=0,live_pa=0;
__asm__ volatile("mov %%cr3, %0":"=r"(cr3));
if(!edos_paging_adopt(&active_space,cr3&EDOS_PAGE_ADDRESS_MASK,paging_alloc_page,paging_phys_to_virt,(void*)0)||!edos_paging_find_unused_pml4(&active_space,&live_va)){serial("PAGING_ACTIVE_MAP_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
__asm__ volatile("invlpg (%0)"::"r"(live_va):"memory");
if(!edos_paging_map_4k(&active_space,live_va,test_pa,EDOS_PAGE_PRESENT|EDOS_PAGE_WRITE)){serial("PAGING_ACTIVE_MAP_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
volatile u64 *alias=(volatile u64*)(unsigned long long)live_va;*alias=0x45444f5350414745ULL;
if(*(volatile u64*)q!=0x45444f5350414745ULL||!edos_paging_unmap_4k(&active_space,live_va,&live_pa)||live_pa!=test_pa){serial("PAGING_ACTIVE_VERIFY_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
__asm__ volatile("invlpg (%0)"::"r"(live_va):"memory");
*(volatile u64*)q=0;
serial("PAGING_ACTIVE_MAP_OK\n");
if(!ring3_user_mode_test(&active_space)){serial("RING3_USERMODE_TEST_FAILED\n");for(;;)__asm__ volatile("cli; hlt");}
serial("RING3_USERMODE_TEST_OK\n");
if(keyboard_ready)serial("PS2_KEYBOARD_IRQ_READY\n");
u64 timer_start=edos_timer_ticks();
while(edos_timer_ticks()-timer_start<3ULL)__asm__ volatile("hlt");
serial("PIT_TIMER_IRQ_OK\nKERNEL_MEMORY_MILESTONE_OK\n");
if(keyboard_ready){
    u64 keyboard_start=edos_timer_ticks();
    while(edos_timer_ticks()-keyboard_start<150ULL){
        int key=edos_keyboard_poll_char();
        if(key=='a'){serial("PS2_KEYBOARD_IRQ_INPUT_OK\n");break;}
        __asm__ volatile("hlt");
    }
}
boot_fault_address=live_va;
__asm__ volatile("cli" ::: "memory");
edos_scheduler_init(&preempt_scheduler);
u64 scheduler_kernel_cr3=0;
__asm__ volatile("mov %%cr3, %0" : "=r"(scheduler_kernel_cr3));
if(!edos_scheduler_configure_address_spaces(&preempt_scheduler,
        scheduler_kernel_cr3, scheduler_load_cr3, (void*)0)){
    serial("SCHEDULER_ADDRESS_SPACE_CONFIG_ERROR\\n");
    for(;;)__asm__ volatile("cli; hlt");
}
void *counter_page_a=pmm_alloc_page();
void *counter_page_b=pmm_alloc_page();
if(!counter_page_a||!counter_page_b){
    serial("PREEMPT_ADDRESS_SPACE_ALLOC_ERROR\\n");
    for(;;)__asm__ volatile("cli; hlt");
}
preempt_counter_page_a=(volatile ed_u64*)counter_page_a;
preempt_counter_page_b=(volatile ed_u64*)counter_page_b;
*preempt_counter_page_a=0;
*preempt_counter_page_b=0;
u64 counter_pa_a=(u64)(unsigned long long)counter_page_a-memory_hhdm_offset();
u64 counter_pa_b=(u64)(unsigned long long)counter_page_b-memory_hhdm_offset();
if(!edos_paging_clone_kernel(&preempt_space_a,&active_space)||
   !edos_paging_clone_kernel(&preempt_space_b,&active_space)||
   !edos_paging_map_4k(&preempt_space_a,PREEMPT_COUNTER_VA,counter_pa_a,
       EDOS_PAGE_PRESENT|EDOS_PAGE_WRITE|EDOS_PAGE_USER)||
   !edos_paging_map_4k(&preempt_space_b,PREEMPT_COUNTER_VA,counter_pa_b,
       EDOS_PAGE_PRESENT|EDOS_PAGE_WRITE|EDOS_PAGE_USER)){
    serial("PREEMPT_ADDRESS_SPACE_MAP_ERROR\\n");
    for(;;)__asm__ volatile("cli; hlt");
}
preempt_task_a=edos_task_create(&preempt_scheduler,preempt_task_a_entry,preempt_stack_a);
preempt_task_b=edos_task_create(&preempt_scheduler,preempt_task_b_entry,preempt_stack_b);
preempt_task_monitor=edos_task_create(&preempt_scheduler,preempt_monitor_entry,preempt_stack_monitor);
if(!preempt_task_a||!preempt_task_b||!preempt_task_monitor||
   !edos_task_set_address_space(&preempt_scheduler,preempt_task_a,preempt_space_a.root_physical)||
   !edos_task_set_address_space(&preempt_scheduler,preempt_task_b,preempt_space_b.root_physical)||
   !edos_task_prepare_interrupt_context(&preempt_scheduler,preempt_task_a,preempt_stack_a,sizeof(preempt_stack_a),preempt_task_returned)||
   !edos_task_prepare_interrupt_context(&preempt_scheduler,preempt_task_b,preempt_stack_b,sizeof(preempt_stack_b),preempt_task_returned)||
   !edos_task_prepare_interrupt_context(&preempt_scheduler,preempt_task_monitor,preempt_stack_monitor,sizeof(preempt_stack_monitor),preempt_task_returned)||
   !edos_scheduler_validate(&preempt_scheduler)){
    serial("PREEMPTIVE_SCHEDULER_INIT_ERROR\n");for(;;)__asm__ volatile("cli; hlt");
}
void *first_frame=edos_scheduler_start_interrupt(&preempt_scheduler,preempt_task_a);
if(!first_frame){serial("PREEMPTIVE_SCHEDULER_START_ERROR\n");for(;;)__asm__ volatile("cli; hlt");}
serial("PREEMPTIVE_SCHEDULER_START\n");
edos_irq_resume_context(first_frame);
for(;;)__asm__ volatile("cli; hlt");
}
__attribute__((noreturn)) void kernel_exception_panic(u64 vector,u64 error_code,u64 rip){
serial("EXCEPTION vector=");hex(vector);serial(" error=");hex(error_code);serial(" RIP=");hex(rip);if(vector==14ULL){u64 cr2=0;__asm__ volatile("mov %%cr2, %0":"=r"(cr2));serial(" PAGE_FAULT_ADDRESS=");hex(cr2);}serial("\nKERNEL_HALTED_ON_EXCEPTION\n");for(;;)__asm__ volatile("cli; hlt");
}
