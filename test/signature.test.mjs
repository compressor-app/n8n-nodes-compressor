import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { sign, SECRET } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { signatureProblem } = require('../dist/nodes/Compressor/signature.js');

const body = '{"id":"job_1","status":"completed"}';

test('a genuine delivery passes', () => {
	assert.equal(signatureProblem(body, sign(body), SECRET), null);
	assert.equal(signatureProblem(Buffer.from(body), sign(body), SECRET), null);
});

test('a second signature is accepted while a secret is rotated', () => {
	const [timestamp, current] = sign(body).split(',');

	assert.equal(
		signatureProblem(body, `${timestamp},v1=${'0'.repeat(64)},${current}`, SECRET),
		null,
	);
});

test('a missing or malformed header is refused', () => {
	assert.match(signatureProblem(body, undefined, SECRET), /missing/);
	assert.match(signatureProblem(body, '', SECRET), /missing/);
	assert.match(signatureProblem(body, 'v1=abc', SECRET), /malformed/);
	assert.match(signatureProblem(body, 't=1,v1=zz', SECRET), /malformed/);
});

test('another secret or a changed body is refused', () => {
	assert.match(signatureProblem(body, sign(body, 'other'), SECRET), /does not match/);
	assert.match(signatureProblem(`${body} `, sign(body), SECRET), /does not match/);
});

test('an old delivery is refused', () => {
	const old = Math.floor(Date.now() / 1000) - 301;

	assert.match(signatureProblem(body, sign(body, SECRET, old), SECRET), /tolerance/);
	assert.equal(signatureProblem(body, sign(body, SECRET, old + 10), SECRET), null);
});
