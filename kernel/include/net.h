#ifndef EDOS_NET_H
#define EDOS_NET_H

typedef unsigned char edos_net_u8;
typedef unsigned short edos_net_u16;
typedef unsigned int edos_net_u32;

#define EDOS_NET_ETHERNET_IPV4 0x0800U
#define EDOS_NET_ETHERNET_ARP  0x0806U
#define EDOS_NET_IP_PROTOCOL_TCP 6U
#define EDOS_NET_IP_PROTOCOL_UDP 17U
#define EDOS_NET_DHCP_SERVER_PORT 67U
#define EDOS_NET_DHCP_CLIENT_PORT 68U

typedef struct {
    const edos_net_u8 *destination;
    const edos_net_u8 *source;
    edos_net_u16 type;
    const edos_net_u8 *payload;
    edos_net_u16 payload_length;
} edos_net_ethernet_view_t;

typedef struct {
    edos_net_u16 operation;
    edos_net_u8 sender_mac[6];
    edos_net_u32 sender_ipv4;
    edos_net_u8 target_mac[6];
    edos_net_u32 target_ipv4;
} edos_net_arp_packet_t;

typedef struct {
    edos_net_u8 header_length;
    edos_net_u8 protocol;
    edos_net_u16 total_length;
    edos_net_u16 identification;
    edos_net_u16 fragment;
    edos_net_u8 source[4];
    edos_net_u8 destination[4];
    const edos_net_u8 *payload;
    edos_net_u16 payload_length;
} edos_net_ipv4_view_t;

typedef struct {
    edos_net_u16 source_port;
    edos_net_u16 destination_port;
    edos_net_u16 length;
    edos_net_u16 checksum;
    const edos_net_u8 *payload;
    edos_net_u16 payload_length;
} edos_net_udp_view_t;

typedef struct {
    edos_net_u32 transaction_id;
    edos_net_u32 offered_ipv4;
    edos_net_u32 subnet_mask;
    edos_net_u32 router_ipv4;
    edos_net_u32 dns_ipv4;
    edos_net_u32 server_ipv4;
    edos_net_u32 lease_seconds;
    edos_net_u8 client_mac[6];
    edos_net_u8 message_type;
    edos_net_u8 has_subnet_mask;
    edos_net_u8 has_router;
    edos_net_u8 has_dns;
    edos_net_u8 has_server;
    edos_net_u8 has_lease;
} edos_net_dhcp_reply_t;

edos_net_u16 edos_net_read_be16(const edos_net_u8 *bytes);
edos_net_u32 edos_net_read_be32(const edos_net_u8 *bytes);
edos_net_u16 edos_net_checksum(const void *data, edos_net_u16 length);
int edos_net_parse_ethernet(const void *frame, edos_net_u16 length,
                            edos_net_ethernet_view_t *view);
int edos_net_parse_arp(const void *packet, edos_net_u16 length,
                       edos_net_arp_packet_t *arp);
int edos_net_parse_ipv4(const void *packet, edos_net_u16 length,
                        edos_net_ipv4_view_t *view);
int edos_net_parse_udp(const edos_net_ipv4_view_t *ip,
                       edos_net_udp_view_t *udp);
/* Parses a bounded DHCP server reply (OFFER, ACK or NAK) from UDP 67 -> 68. */
int edos_net_parse_dhcp_reply(const edos_net_udp_view_t *udp,
                              edos_net_dhcp_reply_t *reply);

#endif
