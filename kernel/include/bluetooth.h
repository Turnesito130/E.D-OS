#ifndef EDOS_BLUETOOTH_H
#define EDOS_BLUETOOTH_H

typedef unsigned char edos_bt_u8;
typedef unsigned short edos_bt_u16;

#define EDOS_BT_HCI_COMMAND_PACKET 0x01U
#define EDOS_BT_HCI_ACL_PACKET 0x02U
#define EDOS_BT_HCI_EVENT_PACKET 0x04U
#define EDOS_BT_HCI_EVENT_COMMAND_COMPLETE 0x0eU
#define EDOS_BT_HCI_EVENT_COMMAND_STATUS 0x0fU

typedef struct {
    edos_bt_u8 event_code;
    const edos_bt_u8 *parameters;
    edos_bt_u8 parameter_length;
} edos_bt_hci_event_t;

typedef struct {
    edos_bt_u16 handle;
    edos_bt_u8 packet_boundary;
    edos_bt_u8 broadcast;
    const edos_bt_u8 *data;
    edos_bt_u16 data_length;
} edos_bt_hci_acl_t;

/* Writes an HCI command packet including its packet-type byte. */
int edos_bt_hci_build_command(edos_bt_u8 *output, unsigned int capacity,
                              edos_bt_u16 opcode, const void *parameters,
                              edos_bt_u8 parameter_length,
                              unsigned int *written);
int edos_bt_hci_parse_event(const void *packet, unsigned int length,
                            edos_bt_hci_event_t *event);
int edos_bt_hci_parse_acl(const void *packet, unsigned int length,
                          edos_bt_hci_acl_t *acl);

#endif
