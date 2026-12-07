#include <assert.h>
#include <stdio.h>
#include "bluetooth.h"

int main(void) {
    edos_bt_u8 command[16] = {0};
    const edos_bt_u8 parameters[3] = {1U, 2U, 3U};
    unsigned int written = 0;
    assert(!edos_bt_hci_build_command(command, 3U, 0x0c03U,
                                      parameters, 3U, &written));
    assert(edos_bt_hci_build_command(command, sizeof(command), 0x0c03U,
                                     parameters, 3U, &written));
    assert(written == 7U && command[0] == EDOS_BT_HCI_COMMAND_PACKET);
    assert(command[1] == 0x03U && command[2] == 0x0cU && command[3] == 3U);
    assert(command[4] == 1U && command[6] == 3U);

    const edos_bt_u8 event_packet[] = {EDOS_BT_HCI_EVENT_PACKET, 0x0eU, 3U, 1U, 3U, 0x0cU};
    edos_bt_hci_event_t event;
    assert(edos_bt_hci_parse_event(event_packet, sizeof(event_packet), &event));
    assert(event.event_code == EDOS_BT_HCI_EVENT_COMMAND_COMPLETE);
    assert(event.parameter_length == 3U && event.parameters[0] == 1U);
    assert(!edos_bt_hci_parse_event(event_packet, sizeof(event_packet) - 1U, &event));

    const edos_bt_u8 acl_packet[] = {EDOS_BT_HCI_ACL_PACKET, 0x01U, 0x20U, 2U, 0U, 0xaaU, 0xbbU};
    edos_bt_hci_acl_t acl;
    assert(edos_bt_hci_parse_acl(acl_packet, sizeof(acl_packet), &acl));
    assert(acl.handle == 1U && acl.packet_boundary == 2U);
    assert(acl.data_length == 2U && acl.data[1] == 0xbbU);
    assert(!edos_bt_hci_parse_acl(acl_packet, sizeof(acl_packet) - 1U, &acl));
    puts("BLUETOOTH_HCI_TESTS_OK");
    return 0;
}
