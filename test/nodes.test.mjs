import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { executeContext, sign, stub, webhookContext } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { Compressor } = require('../dist/nodes/Compressor/Compressor.node.js');
const { CompressorTrigger } = require('../dist/nodes/Compressor/CompressorTrigger.node.js');
const { CompressorApi } = require('../dist/credentials/CompressorApi.credentials.js');

let api;

before(async () => {
	api = await stub();
});

after(() => api.close());

beforeEach(() => {
	api.requests.length = 0;
	api.clear();
});

const png = {
	data: {
		data: Buffer.from('PNGDATA').toString('base64'),
		fileName: 'photo.png',
		mimeType: 'image/png',
	},
};

function compress(parameters = {}, binary = png) {
	return {
		binary,
		parameters: {
			resource: 'file',
			operation: 'compress',
			source: 'binary',
			binaryPropertyName: 'data',
			...parameters,
		},
	};
}

const run = (items, settings) =>
	new Compressor().execute.call(executeContext(api.url, items, settings));

test('the descriptions are what n8n expects', () => {
	const node = new Compressor().description;
	const trigger = new CompressorTrigger().description;
	const credentials = new CompressorApi();

	assert.equal(node.name, 'compressor');
	assert.equal(node.usableAsTool, true);
	assert.deepEqual(node.credentials, [{ name: 'compressorApi', required: true }]);
	assert.equal(trigger.name, 'compressorTrigger');
	assert.deepEqual(trigger.inputs, []);
	assert.equal(trigger.webhooks[0].httpMethod, 'POST');
	assert.equal(credentials.name, 'compressorApi');
	assert.equal(credentials.test.request.url, '/v1/account');
});

test('a binary file is uploaded and the result downloaded', async () => {
	api.reply(200, { ...api.completed(), status: undefined });

	const [[item]] = await run([
		compress({ level: 'ultra', format: 'webp', options: { width: 800 } }),
	]);
	const [upload, fetched] = api.requests;

	assert.equal(upload.method, 'POST');
	assert.equal(upload.path, '/v1/upload');
	assert.equal(upload.headers.authorization, 'Bearer test_key');
	assert.match(upload.headers['idempotency-key'], /^[0-9a-f-]{36}$/);
	assert.match(upload.headers['content-type'], /^multipart\/form-data; boundary=/);
	// The options are a plain field, the file a part with its name and type.
	assert.match(
		upload.text,
		/name="data"\r\n\r\n\{"image":\{"compression":"ultra","output":\{"format":"webp"\},"resize":\{"width":800\}\}\}/,
	);
	assert.match(
		upload.text,
		/name="file"; filename="photo\.png"\r\nContent-Type: image\/png\r\n\r\nPNGDATA/,
	);

	// The download goes to storage without the API key.
	assert.equal(fetched.path, '/d/job_1/photo.webp');
	assert.equal(fetched.headers.authorization, undefined);

	assert.equal(item.json.status, 'completed');
	assert.equal(item.json.saved_bytes, 750);
	assert.equal(item.json.saved_percent, 75);
	assert.deepEqual(item.pairedItem, { item: 0 });
	assert.equal(Buffer.from(item.binary.data.data, 'base64').toString(), 'RESULT');
	assert.equal(item.binary.data.fileName, 'photo.webp');
	assert.equal(item.binary.data.mimeType, 'image/webp');
});

test('the result can go to another field, or not be downloaded', async () => {
	api.reply(200, api.completed());
	api.reply(200, api.completed());

	const [[named, link]] = await run([
		compress({ outputBinaryPropertyName: 'small', options: { fileName: 'other.png' } }),
		compress({ download: false }),
	]);

	assert.match(api.requests[0].text, /filename="other\.png"/);
	assert.ok(named.binary.small);
	assert.equal(link.binary, undefined);
	assert.equal(link.json.url, `${api.url}/d/job_1/photo.webp`);
	assert.deepEqual(link.pairedItem, { item: 1 });
});

test('a URL is fetched by the API', async () => {
	api.reply(200, api.completed());

	await run([
		compress({
			source: 'url',
			url: ' https://example.com/photo.png ',
			format: 'avif',
			download: false,
		}),
	]);

	const [request] = api.requests;

	assert.equal(request.path, '/v1/fetch');
	assert.match(request.headers['content-type'], /application\/json/);
	assert.deepEqual(JSON.parse(request.text), {
		url: 'https://example.com/photo.png',
		image: { output: { format: 'avif' } },
	});
});

test('a queued job is polled until it is completed', async () => {
	api.reply(202, { id: 'job_2', status: 'enqueued' });
	api.reply(200, { id: 'job_2', status: 'processing' });
	api.reply(200, api.completed('job_2'));

	const [[item]] = await run([compress({ download: false })]);

	assert.deepEqual(
		api.requests.map((request) => request.path),
		['/v1/upload', '/v1/jobs/job_2', '/v1/jobs/job_2'],
	);
	assert.equal(item.json.id, 'job_2');
	assert.equal(item.json.status, 'completed');
});

test('a synchronous timeout is followed by polling', async () => {
	api.reply(504, { id: 'job_3', code: 'job_timeout', message: 'The job is still running' });
	api.reply(200, api.completed('job_3'));

	const [[item]] = await run([compress({ download: false })]);

	assert.equal(item.json.id, 'job_3');
});

test('a job that fails while polled is an error', async () => {
	api.reply(202, { id: 'job_4', status: 'enqueued' });
	api.reply(200, {
		id: 'job_4',
		status: 'failed',
		error: { code: 'processing_failed', message: 'The file is damaged' },
	});

	await assert.rejects(run([compress()]), (error) => {
		assert.equal(error.name, 'NodeApiError');
		assert.equal(error.message, 'The file is damaged');
		assert.match(error.description, /processing_failed.*job_4/);
		assert.equal(error.context.itemIndex, 0);

		return true;
	});
});

test('waiting gives up after the timeout', async () => {
	api.reply(202, { id: 'job_5', status: 'enqueued' });
	api.reply(200, { id: 'job_5', status: 'processing' });
	api.reply(200, { id: 'job_5', status: 'processing' });

	await assert.rejects(
		run([compress({ options: { waitTimeout: 1.2 } })]),
		/job_5 did not finish within 1.2 seconds/,
	);
});

test('without waiting the job is queued and returned at once', async () => {
	api.reply(202, { id: 'job_6', status: 'enqueued' });
	api.reply(202, { id: 'job_7', status: 'enqueued' });

	const [[queued, hooked]] = await run([
		compress({ wait: false }),
		compress({ options: { webhookUrl: 'https://n8n.example.com/webhook/abc' } }),
	]);

	assert.equal(api.requests.length, 2);
	assert.match(api.requests[0].text, /\{"async":true\}/);
	assert.match(
		api.requests[1].text,
		/\{"webhook":\{"url":"https:\/\/n8n\.example\.com\/webhook\/abc"\}\}/,
	);
	assert.deepEqual(queued.json, { id: 'job_6', status: 'enqueued' });
	assert.equal(hooked.binary, undefined);
});

test('an error of the API keeps its message, fields, code and request ID', async () => {
	api.reply(422, {
		id: 'req_1',
		code: 'validation_failed',
		message: 'The request has invalid parameters',
		errors: [{ field: 'image.resize.width', message: 'must be at most 16000' }],
	});

	await assert.rejects(run([compress()]), (error) => {
		assert.equal(error.name, 'NodeApiError');
		assert.equal(error.message, 'The request has invalid parameters');
		assert.equal(error.httpCode, '422');
		assert.match(error.description, /image\.resize\.width: must be at most 16000/);
		assert.match(error.description, /validation_failed/);
		assert.match(error.description, /req_1/);

		return true;
	});
});

test('with Continue On Fail an error becomes an item', async () => {
	api.reply(401, { code: 'invalid_api_key', message: 'The API key is not valid' });
	api.reply(200, api.completed());

	const [[failed, fine]] = await run([compress(), compress({ download: false })], {
		continueOnFail: true,
	});

	assert.deepEqual(failed.json, { error: 'The API key is not valid' });
	assert.deepEqual(failed.pairedItem, { item: 0 });
	assert.equal(fine.json.status, 'completed');
});

test('problems with the fields are caught before a request', async () => {
	await assert.rejects(run([compress({}, {})]), /no binary field "data"/);
	await assert.rejects(
		run([compress({ source: 'url', url: 'ftp://example.com/a.png' })]),
		/must start with http/,
	);
	await assert.rejects(run([compress({ options: { extra: '{not json' } })]), /not valid JSON/);
	await assert.rejects(run([compress({ options: { extra: '[1]' } })]), /must be a JSON object/);
	await assert.rejects(
		run([compress({ options: { width: 0.5 } })]),
		/Width must be a whole number/,
	);
	assert.equal(api.requests.length, 0);
});

test('a job is read, waited for and downloaded', async () => {
	api.reply(200, {
		id: 'job/8',
		status: 'failed',
		error: { code: 'fetch_failed', message: 'Not found' },
	});

	const [[failed]] = await run([
		{ parameters: { resource: 'job', operation: 'get', jobId: ' job/8 ' } },
	]);

	assert.equal(api.requests[0].path, '/v1/jobs/job%2F8');
	assert.equal(failed.json.status, 'failed');

	api.reply(200, { id: 'job_9', status: 'processing' });
	api.reply(200, api.completed('job_9'));

	const [[done]] = await run([
		{
			parameters: { resource: 'job', operation: 'get', jobId: 'job_9', wait: true, download: true },
		},
	]);

	assert.equal(done.json.status, 'completed');
	assert.equal(Buffer.from(done.binary.data.data, 'base64').toString(), 'RESULT');

	await assert.rejects(
		run([{ parameters: { resource: 'job', operation: 'get', jobId: ' ' } }]),
		/job ID is empty/,
	);
});

test('the account is read', async () => {
	api.reply(200, {
		id: 'req_2',
		account: { id: 'acc_1' },
		quota: { limit: 10, used: 4, remaining: 6 },
	});

	const [[item]] = await run([{ parameters: { resource: 'account', operation: 'get' } }]);

	assert.equal(api.requests[0].path, '/v1/account');
	assert.equal(item.json.quota.remaining, 6);
});

const deliver = (options) => {
	const context = webhookContext(api.url, options);

	return new CompressorTrigger().webhook
		.call(context)
		.then((result) => ({ result, answer: context.answer }));
};

test('the trigger starts the workflow with a signed delivery', async () => {
	const body = JSON.stringify(api.completed('job_10'));
	const { result, answer } = await deliver({
		body,
		headers: { 'compressor-signature': sign(body), 'compressor-delivery': 'dlv_1' },
		parameters: { events: ['completed', 'failed'] },
	});

	assert.equal(answer.status, null);
	assert.equal(result.workflowData[0][0].json.id, 'job_10');
	assert.equal(result.workflowData[0][0].json.saved_percent, 75);
	assert.equal(result.workflowData[0][0].binary, undefined);
});

test('the trigger can download the result', async () => {
	const body = JSON.stringify(api.completed('job_11'));
	const { result } = await deliver({
		body,
		headers: { 'compressor-signature': sign(body) },
		parameters: { events: ['completed'], download: true, outputBinaryPropertyName: 'file' },
	});

	assert.equal(
		Buffer.from(result.workflowData[0][0].binary.file.data, 'base64').toString(),
		'RESULT',
	);
});

test('the trigger refuses a delivery it cannot verify', async () => {
	const body = JSON.stringify(api.completed());

	for (const headers of [
		{},
		{ 'compressor-signature': sign(body, 'other') },
		{ 'compressor-signature': sign(`${body} `) },
	]) {
		const { result, answer } = await deliver({
			body,
			headers,
			parameters: { events: ['completed'] },
		});

		assert.equal(answer.status, 401);
		assert.deepEqual(result, { noWebhookResponse: true });
	}

	await assert.rejects(
		deliver({ body, headers: { 'compressor-signature': sign(body) }, secret: '' }),
		/no webhook signing secret/,
	);
});

test('the trigger drops repeated deliveries and events it was not asked for', async () => {
	const staticData = {};
	const body = JSON.stringify(api.completed());
	const headers = { 'compressor-signature': sign(body), 'compressor-delivery': 'dlv_2' };
	const parameters = { events: ['completed'] };

	const first = await deliver({ body, headers, parameters, staticData });
	const second = await deliver({ body, headers, parameters, staticData });

	assert.ok(first.result.workflowData);
	assert.deepEqual(second.result, {});
	assert.deepEqual(staticData.deliveries, ['dlv_2']);

	const failed = JSON.stringify({
		id: 'job_12',
		status: 'failed',
		error: { code: 'processing_failed' },
	});
	const other = await deliver({
		body: failed,
		headers: { 'compressor-signature': sign(failed) },
		parameters,
	});

	assert.deepEqual(other.result, {});
});
