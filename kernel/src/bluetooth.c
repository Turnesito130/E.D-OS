#include "bluetooth.h"

static edos_bt_u16 read_le16(const edos_bt_u8 *bytes) {
    return (edos_bt_u16)((edos_bt_u16)bytes[0] |
                         ((edos_bt_u16)bytes[1] << 8));
}

int edos_bt_hci_build_command(edos_bt_u8 *output, unsigned int capacity,
                              edos_bt_u16 opcode, const void *parameters,
                              edos_bt_u8 parameter_length,
                              unsigned int *written) {
    unsigned int required = 4U + parameter_length;
    if (!output || !written || capacity < required ||
        (parameter_length && !parameters))
        return 0;
    output[0] = EDOS_BT_HCI_COMMAND_PACKET;
    output[1] = (edos_bt_u8)(opcode & 0xffU);
    output[2] = (edos_bt_u8)(opcode >> 8);
    output[3] = parameter_length;
    const edos_bt_u8 *input = (const edos_bt_u8 *)parameters;
    for (unsigned int i = 0; i < parameter_length; ++i)
        output[4U + i] = input[i];
    *written = required;
    return 1;
}

int edos_bt_hci_parse_event(const void *packet, unsigned int length,
                            edos_bt_hci_event_t *event) {
    if (!packet || !event || length < 3U) return 0;
    const edos_bt_u8 *bytes = (const edos_bt_u8 *)packet;
    if (bytes[0] != EDOS_BT_HCI_EVENT_PACKET ||
        (unsigned int)bytes[2] + 3U != length)
        return 0;
    event->event_code = bytes[1];
    event->parameter_length = bytes[2];
    event->parameters = bytes + 3U;
    return 1;
}

int edos_bt_hci_parse_acl(const void *packet, unsigned int length,
                          edos_bt_hci_acl_t *acl) {
    if (!packet || !acl || length < 5U) return 0;
    const edos_bt_u8 *bytes = (const edos_bt_u8 *)packet;
    if (bytes[0] != EDOS_BT_HCI_ACL_PACKET) return 0;
    edos_bt_u16 flags = read_le16(bytes + 1U);
    edos_bt_u16 data_length = read_le16(bytes + 3U);
    if ((unsigned int)data_length + 5U != length) return 0;
    acl->handle = (edos_bt_u16)(flags & 0x0fffU);
    acl->packet_boundary = (edos_bt_u8)((flags >> 12) & 3U);
    acl->broadcast = (edos_bt_u8)((flags >> 14) & 3U);
    acl->data = bytes + 5U;
    acl->data_length = data_length;
    return 1;
}
