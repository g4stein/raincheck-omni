import { sign, verify } from 'node:crypto';
import { creditedExpiry } from './credit.mjs';

function payload({ network, witness, start, end }) {
  if (![network, witness].every(id => typeof id === 'string' && id.length > 0)) {
    throw new TypeError('Network and witness IDs are required');
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
    throw new RangeError('Expected a nonempty interval in integer Unix seconds');
  }
  return Buffer.from(JSON.stringify(['raincheck.outage.v1', network, witness, start, end]));
}

function requireProbeKey(key, type) {
  if (key?.type !== type || key.asymmetricKeyType !== 'ec' ||
      key.asymmetricKeyDetails.namedCurve !== 'secp256k1') {
    throw new TypeError('Expected a secp256k1 ' + type + ' key');
  }
}

export function signObservation({ network, witness, start, end }, privateKey) {
  requireProbeKey(privateKey, 'private');
  const report = { network, witness, start, end };
  const signature = sign('sha256', payload(report), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return { ...report, signature: signature.toString('hex') };
}

// enrollment is the trusted map for this plan's network, supplied by the operator.
export function expiryFromSignedReports(plan, enrollment, reports) {
  if (!(enrollment instanceof Map) || enrollment.size !== 2) {
    throw new TypeError('Enroll exactly two probe keys');
  }
  const identities = new Set();
  for (const key of enrollment.values()) {
    requireProbeKey(key, 'public');
    const jwk = key.export({ format: 'jwk' });
    identities.add(JSON.stringify([jwk.x, jwk.y]));
  }
  if (identities.size !== 2) throw new Error('Witnesses must have different keys');
  const observations = [];
  for (const report of reports) {
    const key = enrollment.get(report.witness);
    if (!key || report.network !== plan.network) continue;
    if (typeof report.signature !== 'string' || !/^[0-9a-f]{128}$/.test(report.signature) ||
        !verify('sha256', payload(report), { key, dsaEncoding: 'ieee-p1363' },
          Buffer.from(report.signature, 'hex'))) {
      throw new Error('Invalid probe signature');
    }
    observations.push(report);
  }
  return creditedExpiry(plan, [...enrollment.keys()], observations);
}
