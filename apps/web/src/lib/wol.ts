/**
 * Wake-on-LAN (SPEC.md "Actions"): the magic packet is six 0xFF bytes and then the MAC address sixteen times,
 * sent as a UDP broadcast. Pure code, so it can be tested.
 */
export function magicPacket(mac: string): Buffer {
  const hex = mac.replace(/[^0-9a-fA-F]/g, '')
  if (hex.length !== 12) throw new Error(`"${mac}" isn't a MAC address`)
  const bytes = Buffer.from(hex, 'hex')
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => bytes)])
}

/** The MAC to wake: the one in hosts.yaml, else the first real one the agent reported. */
export function wakeMac(configured: string | undefined, interfaces: { mac?: string }[] | undefined): string | null {
  if (configured) return configured
  const found = (interfaces ?? []).map((i) => i.mac).find((m) => !!m && !/^(00[:-]){5}00$/.test(m))
  return found ?? null
}
