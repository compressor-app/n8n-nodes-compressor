// A stand-in for the API and for the parts of n8n the nodes use.

import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';

export const SECRET = 'whsec_test';

/** Starts a server that answers from a queue of replies and records requests. */
export async function stub() {
	const requests = [];
	const replies = [];

	const server = createServer((request, response) => {
		const chunks = [];

		request.on('data', (chunk) => chunks.push(chunk));
		request.on('end', () => {
			const body = Buffer.concat(chunks);

			requests.push({
				method: request.method,
				path: request.url,
				headers: request.headers,
				body,
				text: body.toString('latin1'),
			});

			if (request.url.startsWith('/d/')) {
				response.writeHead(200, { 'Content-Type': 'image/webp' });
				response.end('RESULT');

				return;
			}

			const reply = replies.shift() ?? { status: 500, body: { message: 'no reply queued' } };

			response.writeHead(reply.status, { 'Content-Type': 'application/json' });
			response.end(JSON.stringify(reply.body));
		});
	});

	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

	const url = `http://127.0.0.1:${server.address().port}`;

	return {
		url,
		requests,
		reply: (status, body) => replies.push({ status, body }),
		clear: () => replies.splice(0),
		completed: (id = 'job_1') => ({
			id,
			status: 'completed',
			url: `${url}/d/${id}/photo.webp`,
			input: { name: 'photo.png', type: 'image', format: 'png', mime: 'image/png', size: 1000 },
			output: { name: 'photo.webp', type: 'image', format: 'webp', mime: 'image/webp', size: 250 },
		}),
		close: () => new Promise((resolve) => server.close(resolve)),
	};
}

async function http(options) {
	const headers = { ...(options.headers ?? {}) };
	let body = options.body;

	if (body !== undefined && !(body instanceof FormData) && typeof body === 'object') {
		body = JSON.stringify(body);
		headers['Content-Type'] = 'application/json';
	}

	const response = await fetch(options.url, { method: options.method ?? 'GET', headers, body });

	if (!options.ignoreHttpStatusErrors && !response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}

	const data =
		options.encoding === 'arraybuffer'
			? Buffer.from(await response.arrayBuffer())
			: await response.text();

	return options.returnFullResponse ? { statusCode: response.status, body: data } : data;
}

const node = { name: 'Compressor', type: 'n8n-nodes-compressor.compressor', typeVersion: 1 };

function helpers(context, baseUrl) {
	return {
		httpRequest: (options) => http(options),
		httpRequestWithAuthentication(name, options) {
			if (this !== context || name !== 'compressorApi') {
				throw new Error('called without the node as `this`, or with other credentials');
			}

			if (!options.url.startsWith(baseUrl)) {
				throw new Error(`the API key would be sent to ${options.url}`);
			}

			return http({
				...options,
				headers: { ...options.headers, Authorization: 'Bearer test_key' },
			});
		},
		prepareBinaryData: async (buffer, fileName, mimeType) => ({
			data: buffer.toString('base64'),
			fileName,
			mimeType,
		}),
	};
}

/** The `this` of `execute`, with one set of parameters per input item. */
export function executeContext(baseUrl, items, { continueOnFail = false } = {}) {
	const context = {
		getInputData: () => items.map((item) => ({ json: {}, binary: item.binary })),
		getNode: () => node,
		continueOnFail: () => continueOnFail,
		getCredentials: async () => ({ apiKey: 'test_key', baseUrl: `${baseUrl}/` }),
		getNodeParameter(name, index, fallback) {
			const value = items[index].parameters[name];

			return value === undefined ? fallback : value;
		},
	};

	context.helpers = {
		...helpers(context, baseUrl),
		assertBinaryData(index, field) {
			const binary = items[index].binary?.[field];

			if (!binary) {
				throw new Error(`no binary field "${field}"`);
			}

			return binary;
		},
		getBinaryDataBuffer: async (index, field) =>
			Buffer.from(items[index].binary[field].data, 'base64'),
	};

	return context;
}

export function sign(body, secret = SECRET, timestamp = Math.floor(Date.now() / 1000)) {
	const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

	return `t=${timestamp},v1=${signature}`;
}

/** The `this` of `webhook` for one delivery. */
export function webhookContext(
	baseUrl,
	{ body, headers = {}, parameters = {}, secret = SECRET, staticData = {} },
) {
	const answer = { status: null, text: null };

	const response = {
		status(code) {
			answer.status = code;

			return response;
		},
		send(text) {
			answer.text = text;

			return response;
		},
		end: () => response,
	};

	const context = {
		answer,
		getNode: () => ({ ...node, name: 'Compressor Trigger' }),
		getCredentials: async () => ({ apiKey: 'test_key', baseUrl, webhookSecret: secret }),
		getRequestObject: () => ({ headers, rawBody: Buffer.from(body) }),
		getResponseObject: () => response,
		getBodyData: () => JSON.parse(body),
		getWorkflowStaticData: () => staticData,
		getNodeParameter(name, fallback) {
			const value = parameters[name];

			return value === undefined ? fallback : value;
		},
	};

	context.helpers = helpers(context, baseUrl);

	return context;
}
