#include "net.h"

static void copy_bytes(edos_net_u8 *destination, const edos_net_u8 *source,
                       unsigned int length) {
    for (unsigned int i = 0; i < length; ++i) destination[i] = source[i];
}

edos_net_u16 edos_net_read_be16(const edos_net_u8 *bytes) {
    if (!bytes) return 0;
    return (edos_net_u16)(((edos_net_u16)bytes[0] << 8) | bytes[1]);
}

edos_net_u32 edos_net_read_be32(const edos_net_u8 *bytes) {
    if (!bytes) return 0;
    return ((edos_net_u32)bytes[0] << 24) |
           ((edos_net_u32)bytes[1] << 16) |
           ((edos_net_u32)bytes[2] << 8) | bytes[3];
}

edos_net_u16 edos_net_checksum(const void *data, edos_net_u16 length) {
    if (!data && length) return 0;
    const edos_net_u8 *bytes = (const edos_net_u8 *)data;
    edos_net_u32 sum = 0;
    unsigned int i = 0;
    while (i + 1U < length) {
        sum += ((edos_net_u32)bytes[i] << 8) | bytes[i + 1U];
        i += 2U;
    }
    if (i < length) sum += (edos_net_u32)bytes[i] << 8;
    while (sum >> 16) sum = (sum & 0xffffU) + (sum >> 16);
    return (edos_net_u16)~sum;
}

int edos_net_parse_ethernet(const void *frame, edos_net_u16 length,
                            edos_net_ethernet_view_t *view) {
    if (!frame || !view || length < 14U) return 0;
    const edos_net_u8 *bytes = (const edos_net_u8 *)frame;
    view->destination = bytes;
    view->source = bytes + 6U;
    view->type = edos_net_read_be16(bytes + 12U);
    view->payload = bytes + 14U;
    view->payload_length = (edos_net_u16)(length - 14U);
    return 1;
}

int edos_net_parse_arp(const void *packet, edos_net_u16 length,
                       edos_net_arp_packet_t *arp) {
    if (!packet || !arp || length < 28U) return 0;
    const edos_net_u8 *bytes = (const edos_net_u8 *)packet;
    if (edos_net_read_be16(bytes) != 1U ||
        edos_net_read_be16(bytes + 2U) != EDOS_NET_ETHERNET_IPV4 ||
        bytes[4] != 6U || bytes[5] != 4U)
        return 0;
    edos_net_u16 operation = edos_net_read_be16(bytes + 6U);
    if (operation != 1U && operation != 2U) return 0;
    arp->operation = operation;
    copy_bytes(arp->sender_mac, bytes + 8U, 6U);
    arp->sender_ipv4 = edos_net_read_be32(bytes + 14U);
    copy_bytes(arp->target_mac, bytes + 18U, 6U);
    arp->target_ipv4 = edos_net_read_be32(bytes + 24U);
    return 1;
}

int edos_net_parse_ipv4(const void *packet, edos_net_u16 length,
                        edos_net_ipv4_view_t *view) {
    if (!packet || !view || length < 20U) return 0;
    const edos_net_u8 *bytes = (const edos_net_u8 *)packet;
    if ((bytes[0] >> 4) != 4U) return 0;
    unsigned int header_length = (unsigned int)(bytes[0] & 0x0fU) * 4U;
    edos_net_u16 total_length = edos_net_read_be16(bytes + 2U);
    if (header_length < 20U || header_length > 60U ||
        header_length > length || total_length < header_length ||
        total_length > length)
        return 0;
    if (edos_net_checksum(bytes, (edos_net_u16)header_length) != 0U)
        return 0;
    edos_net_u16 fragment = edos_net_read_be16(bytes + 6U);
    /* Fragment reassembly is not implemented yet; reject fragmented datagrams. */
    if ((fragment & 0x3fffU) != 0U) return 0;
    view->header_length = (edos_net_u8)header_length;
    view->protocol = bytes[9];
    view->total_length = total_length;
    view->identification = edos_net_read_be16(bytes + 4U);
    view->fragment = fragment;
    copy_bytes(view->source, bytes + 12U, 4U);
    copy_bytes(view->destination, bytes + 16U, 4U);
    view->payload = bytes + header_length;
    view->payload_length = (edos_net_u16)(total_length - header_length);
    return 1;
}

int edos_net_parse_udp(const edos_net_ipv4_view_t *ip,
                       edos_net_udp_view_t *udp) {
    if (!ip || !udp || ip->protocol != EDOS_NET_IP_PROTOCOL_UDP ||
        !ip->payload || ip->payload_length < 8U)
        return 0;
    const edos_net_u8 *bytes = ip->payload;
    edos_net_u16 udp_length = edos_net_read_be16(bytes + 4U);
    if (udp_length < 8U || udp_length != ip->payload_length) return 0;
    udp->source_port = edos_net_read_be16(bytes);
    udp->destination_port = edos_net_read_be16(bytes + 2U);
    udp->length = udp_length;
    udp->checksum = edos_net_read_be16(bytes + 6U);
    udp->payload = bytes + 8U;
    udp->payload_length = (edos_net_u16)(udp_length - 8U);
    /* A zero UDP checksum is legal in IPv4. Non-zero checksum verification
       requires the IPv4 pseudo-header and is deliberately left to the caller. */
    return 1;
}

int edos_net_parse_dhcp_reply(const edos_net_udp_view_t *udp,
                              edos_net_dhcp_reply_t *reply) {
    if (!udp || !reply || !udp->payload ||
        udp->source_port != EDOS_NET_DHCP_SERVER_PORT ||
        udp->destination_port != EDOS_NET_DHCP_CLIENT_PORT ||
        udp->payload_length < 240U)
        return 0;

    const edos_net_u8 *bytes = udp->payload;
    /* BOOTREPLY, Ethernet, six-byte hardware address and DHCP magic cookie. */
    if (bytes[0] != 2U || bytes[1] != 1U || bytes[2] != 6U ||
        edos_net_read_be32(bytes + 236U) != 0x63825363U)
        return 0;

    edos_net_dhcp_reply_t parsed = {0};
    parsed.transaction_id = edos_net_read_be32(bytes + 4U);
    parsed.offered_ipv4 = edos_net_read_be32(bytes + 16U);
    copy_bytes(parsed.client_mac, bytes + 28U, 6U);

    unsigned int offset = 240U;
    unsigned int seen = 0U;
    int found_end = 0;
    while (offset < udp->payload_length) {
        edos_net_u8 code = bytes[offset++];
        if (code == 0U) continue; /* PAD */
        if (code == 255U) {
            found_end = 1;
            break;
        }
        if (offset >= udp->payload_length) return 0;
        edos_net_u8 option_length = bytes[offset++];
        if ((unsigned int)option_length > (unsigned int)udp->payload_length - offset)
            return 0;
        const edos_net_u8 *value = bytes + offset;
        unsigned int bit = 0U;
        switch (code) {
            case 53U: /* DHCP message type */
                bit = 1U;
                if (option_length != 1U ||
                    (value[0] != 2U && value[0] != 5U && value[0] != 6U))
                    return 0;
                parsed.message_type = value[0];
                break;
            case 1U: /* subnet mask */
                bit = 2U;
                if (option_length != 4U) return 0;
                parsed.subnet_mask = edos_net_read_be32(value);
                parsed.has_subnet_mask = 1U;
                break;
            case 3U: /* router list */
                bit = 4U;
                if (option_length < 4U || (option_length % 4U) != 0U) return 0;
                parsed.router_ipv4 = edos_net_read_be32(value);
                parsed.has_router = 1U;
                break;
            case 6U: /* DNS server list */
                bit = 8U;
                if (option_length < 4U || (option_length % 4U) != 0U) return 0;
                parsed.dns_ipv4 = edos_net_read_be32(value);
                parsed.has_dns = 1U;
                break;
            case 51U: /* lease time */
                bit = 16U;
                if (option_length != 4U) return 0;
                parsed.lease_seconds = edos_net_read_be32(value);
                parsed.has_lease = 1U;
                break;
            case 54U: /* server identifier */
                bit = 32U;
                if (option_length != 4U) return 0;
                parsed.server_ipv4 = edos_net_read_be32(value);
                parsed.has_server = 1U;
                break;
            default:
                break; /* Unknown options are safely skipped. */
        }
        if (bit && (seen & bit)) return 0; /* Ambiguous duplicate known option. */
        seen |= bit;
        offset += option_length;
    }
    if (!found_end || !(seen & 1U)) return 0;
    *reply = parsed;
    return 1;
}
