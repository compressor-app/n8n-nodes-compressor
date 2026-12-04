import { createHmac, timingSafeEqual } from 'crypto';

/** How far the timestamp of a delivery may be from now, in seconds. */
export const TOLERANCE = 300;

/**
 * Checks the `Compressor-Signature` header of a webhook delivery:
 * `t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`.
 *
 * Returns why the delivery is refused, or `null` when it is genuine.
 */
export function signatureProblem(
	body: Buffer | string,
	header: string | undefined,
	secret: string,
	now: number = Date.now() / 1000,
): string | null {
	if (typeof header !== 'string' || header === '') {
		return 'The Compressor-Signature header is missing';
	}

	let timestamp: number | null = null;
	const signatures: string[] = [];

	for (const item of header.split(',')) {
		const separator = item.indexOf('=');

		if (separator === -1) {
			continue;
		}

		const key = item.slice(0, separator).trim();
		const value = item.slice(separator + 1).trim();

		if (key === 't' && /^\d+$/.test(value)) {
			timestamp = Number(value);
		} else if (key === 'v1' && /^[0-9a-fA-F]{64}$/.test(value)) {
			signatures.push(value);
		}
	}

	if (timestamp === null || signatures.length === 0) {
		return 'The Compressor-Signature header is malformed';
	}

	const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest();

	const matches = signatures.some((signature) => {
		const given = Buffer.from(signature, 'hex');

		return given.length === expected.length && timingSafeEqual(given, expected);
	});

	if (!matches) {
		return 'The webhook signature does not match the payload';
	}

	if (Math.abs(now - timestamp) > TOLERANCE) {
		return `The webhook timestamp is outside the tolerance of ${TOLERANCE} seconds`;
	}

	return null;
}
