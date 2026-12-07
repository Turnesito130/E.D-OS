#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "net.h"

int main(void) {
    edos_net_u8 frame[14U + 28U] = {0};
    frame[0] = 0xffU; frame[6] = 0x02U;
    frame[12] = 0x08U; frame[13] = 0x06U;
    edos_net_ethernet_view_t eth;
    assert(!edos_net_parse_ethernet(frame, 13U, &eth));
    assert(edos_net_parse_ethernet(frame, sizeof(frame), &eth));
    assert(eth.type == EDOS_NET_ETHERNET_ARP && eth.payload_length == 28U);
    edos_net_u8 *arp_bytes = (edos_net_u8 *)eth.payload;
    arp_bytes[0] = 0; arp_bytes[1] = 1;
    arp_bytes[2] = 8; arp_bytes[3] = 0;
    arp_bytes[4] = 6; arp_bytes[5] = 4;
    arp_bytes[6] = 0; arp_bytes[7] = 1;
    arp_bytes[8] = 0x02; arp_bytes[14] = 192; arp_bytes[15] = 168;
    arp_bytes[16] = 1; arp_bytes[17] = 10;
    arp_bytes[24] = 192; arp_bytes[25] = 168; arp_bytes[26] = 1; arp_bytes[27] = 1;
    edos_net_arp_packet_t arp;
    assert(edos_net_parse_arp(eth.payload, eth.payload_length, &arp));
    assert(arp.operation == 1U && arp.sender_ipv4 == 0xc0a8010aU);
    arp_bytes[4] = 5U;
    assert(!edos_net_parse_arp(eth.payload, eth.payload_length, &arp));

    edos_net_u8 ip[20U + 8U + 3U] = {0};
    ip[0] = 0x45U; ip[2] = 0; ip[3] = sizeof(ip);
    ip[8] = 64U; ip[9] = EDOS_NET_IP_PROTOCOL_UDP;
    ip[12] = 10U; ip[15] = 1U; ip[16] = 10U; ip[19] = 2U;
    ip[20] = 0x04U; ip[21] = 0xd2U;
    ip[22] = 0x00U; ip[23] = 0x35U;
    ip[24] = 0U; ip[25] = 11U;
    ip[26] = 0U; ip[27] = 0U;
    ip[28] = 'D'; ip[29] = 'N'; ip[30] = 'S';
    edos_net_u16 sum = edos_net_checksum(ip, 20U);
    ip[10] = (edos_net_u8)(sum >> 8); ip[11] = (edos_net_u8)sum;
    edos_net_ipv4_view_t ipv4;
    assert(edos_net_parse_ipv4(ip, sizeof(ip), &ipv4));
    assert(ipv4.protocol == EDOS_NET_IP_PROTOCOL_UDP);
    edos_net_udp_view_t udp;
    assert(edos_net_parse_udp(&ipv4, &udp));
    assert(udp.source_port == 1234U && udp.destination_port == 53U);
    assert(udp.payload_length == 3U && memcmp(udp.payload, "DNS", 3U) == 0);
    ip[10] = 0; ip[11] = 0;
    assert(!edos_net_parse_ipv4(ip, sizeof(ip), &ipv4));
    ip[10] = (edos_net_u8)(sum >> 8); ip[11] = (edos_net_u8)sum;
    ip[6] = 0x20U;
    sum = edos_net_checksum(ip, 20U);
    ip[10] = (edos_net_u8)(sum >> 8); ip[11] = (edos_net_u8)sum;
    assert(!edos_net_parse_ipv4(ip, sizeof(ip), &ipv4));
    puts("NETWORK_PROTOCOL_TESTS_OK");
    return 0;
}
