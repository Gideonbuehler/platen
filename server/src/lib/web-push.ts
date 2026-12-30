import { createCipheriv, createECDH, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { importJWK, SignJWT } from 'jose';

/**
 * Standard Web Push: encrypting a message for one browser (RFC 8291), signing
 * the request (VAPID, RFC 8292), and posting it to the browser's push service.
 */

export interface PushKeys {
  /** The browser's public key, base64url. */
  p256dh: string;
  /** The secret it shares with this server, base64url. */
  auth: string;
}

/** Both base64url: the public key as an uncompressed point, the private one as its number. */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/** Who a push service can turn to about these pushes. Apple refuses pushes without a real one. */
const CONTACT = 'https://github.com/Gideonbuehler/platen';
/** How long a push service keeps trying a browser that is offline. */
const TTL_SECONDS = 3 * 24 * 60 * 60;
const RECORD_SIZE = 4096;

export function createVapidKeys(): VapidKeys {
  const { x, y, d } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
  const publicKey = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x!, 'base64url'),
    Buffer.from(y!, 'base64url'),
  ]).toString('base64url');
  return { publicKey, privateKey: d! };
}

/** `sender` is for the tests; every message otherwise gets a key and salt of its own. */
export function encryptPush(
  keys: PushKeys,
  message: string,
  sender?: { privateKey: Buffer; salt: Buffer },
): Buffer {
  const browserKey = Buffer.from(keys.p256dh, 'base64url');
  const ecdh = createECDH('prime256v1');
  if (sender) ecdh.setPrivateKey(sender.privateKey);
  else ecdh.generateKeys();
  const ownKey = ecdh.getPublicKey();
  const salt = sender?.salt ?? randomBytes(16);

  const derive = (from: Buffer, using: Buffer, info: Buffer | string, length: number) =>
    Buffer.from(hkdfSync('sha256', from, using, info, length));
  const secret = derive(
    ecdh.computeSecret(browserKey),
    Buffer.from(keys.auth, 'base64url'),
    Buffer.concat([Buffer.from('WebPush: info\0'), browserKey, ownKey]),
    32,
  );
  const cipher = createCipheriv(
    'aes-128-gcm',
    derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16),
    derive(secret, salt, 'Content-Encoding: nonce\0', 12),
  );

  const header = Buffer.alloc(5);
  header.writeUInt32BE(RECORD_SIZE);
  header.writeUInt8(ownKey.length, 4);
  return Buffer.concat([
    salt,
    header,
    ownKey,
    cipher.update(message, 'utf8'),
    // Marks the last (here: only) record.
    cipher.update(Buffer.from([2])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

export async function vapidHeader(endpoint: string, keys: VapidKeys): Promise<string> {
  const point = Buffer.from(keys.publicKey, 'base64url');
  const key = await importJWK(
    {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
      d: keys.privateKey,
    },
    'ES256',
  );
  const token = await new SignJWT()
    .setProtectedHeader({ typ: 'JWT', alg: 'ES256' })
    .setAudience(new URL(endpoint).origin)
    .setExpirationTime('12h')
    .setSubject(CONTACT)
    .sign(key);
  return `vapid t=${token}, k=${keys.publicKey}`;
}

// ---------------------------------------------------------------------------
// Where a push may go
//
// The browser says where its pushes go, and so anyone signed in could name an
// address inside the network this server stands in. The name is checked when
// it is registered, and what it resolves to at the moment of connecting, so a
// name that is pointed elsewhere later gets nowhere either.
// ---------------------------------------------------------------------------

const reservedV4 = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  reservedV4.addSubnet(address, prefix, 'ipv4');
}

/** Everything public in IPv6 is in here, minus what wraps an IPv4 address or is for documentation. */
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const reservedV6 = new BlockList();
reservedV6.addSubnet('2001::', 23, 'ipv6');
reservedV6.addSubnet('2001:db8::', 32, 'ipv6');
reservedV6.addSubnet('2002::', 16, 'ipv6');

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !reservedV4.check(address, 'ipv4');
    case 6:
      return globalV6.check(address, 'ipv6') && !reservedV6.check(address, 'ipv6');
    default:
      return false;
  }
}

/** An https address by name, on the usual port, that is not plainly inside the network. */
export function isPushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return false;
  // URL has already turned 0x7f.1 and the like into 127.0.0.1.
  const host = url.hostname.replace(/\.$/, '');
  if (host.startsWith('[') || isIP(host) !== 0 || !host.includes('.')) return false;
  return !/\.(localhost|local|internal|lan|home|arpa)$/.test(host);
}

/** `dns.lookup`, but blind to addresses that are not on the public internet. */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    const usable = addresses.filter(({ address }) => isPublicAddress(address));
    const first = usable[0];
    if (!first) return callback(new Error(`${hostname} is not a public address`), '', 0);
    if (options.all) callback(null, usable);
    else callback(null, first.address, first.family);
  });
};

/** Posts one encrypted push; resolves to the status it was answered with. Follows no redirects. */
export function postPush(endpoint: string, authorization: string, body: Buffer): Promise<number> {
  return new Promise((resolve, reject) => {
    // An address given as a number never reaches the lookup below.
    if (!isPushEndpoint(endpoint)) return reject(new Error('Not a push service address'));
    const outgoing = request(
      endpoint,
      {
        method: 'POST',
        agent: false,
        lookup: publicLookup,
        signal: AbortSignal.timeout(10_000),
        headers: {
          authorization,
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          'content-length': body.length,
          ttl: TTL_SECONDS,
          urgency: 'normal',
        },
      },
      (response) => {
        resolve(response.statusCode ?? 0);
        // Only the status matters, however much more there is.
        response.destroy();
      },
    );
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}
