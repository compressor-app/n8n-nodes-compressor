import { randomUUID } from 'crypto';
import type {
	IBinaryData,
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';

type Context = IExecuteFunctions | IWebhookFunctions;

export interface ApiResponse {
	status: number;
	body: IDataObject;
}

/** A request for the API: uploads and fetches may take minutes. */
const REQUEST_TIMEOUT = 10 * 60 * 1000;

async function baseUrl(context: Context): Promise<string> {
	const credentials = await context.getCredentials('compressorApi');
	const url = String(credentials.baseUrl || 'https://api.compressor.app').trim();

	return url.replace(/\/+$/, '');
}

function parse(body: unknown): IDataObject {
	if (Buffer.isBuffer(body)) {
		body = body.toString('utf8');
	}

	if (typeof body === 'string') {
		const text = body;

		try {
			body = JSON.parse(text);
		} catch {
			return { message: text.slice(0, 500) };
		}
	}

	return typeof body === 'object' && body !== null ? (body as IDataObject) : {};
}

/** Sends a request with the API key. Error answers are returned, not thrown. */
export async function apiRequest(
	context: Context,
	method: IHttpRequestMethods,
	path: string,
	extra: Partial<IHttpRequestOptions> = {},
): Promise<ApiResponse> {
	const options: IHttpRequestOptions = {
		method,
		url: `${await baseUrl(context)}${path}`,
		timeout: REQUEST_TIMEOUT,
		...extra,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	};

	const response = (await context.helpers.httpRequestWithAuthentication.call(
		context,
		'compressorApi',
		options,
	)) as { statusCode: number; body: unknown };

	return { status: response.statusCode, body: parse(response.body) };
}

/** Turns an error answer of the API into the error n8n shows. */
export function apiError(
	context: Context,
	response: ApiResponse,
	itemIndex?: number,
): NodeApiError {
	const { status, body } = response;
	const message =
		typeof body.message === 'string' && body.message ? body.message : `HTTP ${status}`;
	const details: string[] = [];

	if (Array.isArray(body.errors)) {
		for (const entry of body.errors as IDataObject[]) {
			details.push(`${String(entry.field)}: ${String(entry.message)}`);
		}
	}

	if (typeof body.code === 'string') {
		details.push(`Code: ${body.code}`);
	}

	if (typeof body.id === 'string') {
		details.push(`Request ID: ${body.id}`);
	}

	return new NodeApiError(context.getNode(), body as JsonObject, {
		message,
		description: details.join('. '),
		httpCode: String(status),
		itemIndex,
	});
}

function jobFailed(context: Context, job: IDataObject, itemIndex?: number): NodeApiError {
	const error = (job.error ?? {}) as IDataObject;

	return new NodeApiError(context.getNode(), job as JsonObject, {
		message: typeof error.message === 'string' && error.message ? error.message : 'The job failed',
		description: `Code: ${String(error.code ?? 'processing_failed')}. Job ID: ${String(job.id)}`,
		itemIndex,
	});
}

/** A synchronous result has no status: it is a finished job. */
export function present(job: IDataObject): IDataObject {
	const result: IDataObject = { ...job };

	if (!result.status) {
		result.status = 'completed';
	}

	const input = result.input as IDataObject | undefined;
	const output = result.output as IDataObject | undefined;

	if (
		result.status === 'completed' &&
		typeof input?.size === 'number' &&
		typeof output?.size === 'number'
	) {
		const saved = input.size - output.size;

		result.saved_bytes = saved;
		result.saved_percent = input.size > 0 ? Math.round((saved / input.size) * 1000) / 10 : 0;
	}

	return result;
}

/** Reads a job once. */
export async function getJob(
	context: Context,
	id: string,
	itemIndex?: number,
): Promise<IDataObject> {
	const response = await apiRequest(context, 'GET', `/v1/jobs/${encodeURIComponent(id)}`);

	if (response.status >= 400) {
		throw apiError(context, response, itemIndex);
	}

	return present(response.body);
}

/** Polls a job until it is finished. A failed job is an error. */
export async function waitForJob(
	context: Context,
	id: string,
	timeoutSeconds: number,
	itemIndex?: number,
): Promise<IDataObject> {
	const deadline = Date.now() + timeoutSeconds * 1000;
	let interval = 1000;

	for (;;) {
		const remaining = deadline - Date.now();

		if (remaining <= 0) {
			throw new NodeOperationError(
				context.getNode(),
				`Job ${id} did not finish within ${timeoutSeconds} seconds`,
				{
					description:
						'The job keeps running. Read it later with the Job > Get operation, or raise Wait Timeout.',
					itemIndex,
				},
			);
		}

		await sleep(Math.min(interval, remaining));

		const job = await getJob(context, id, itemIndex);

		if (job.status === 'completed') {
			return job;
		}

		if (job.status === 'failed') {
			throw jobFailed(context, job, itemIndex);
		}

		interval = Math.min(interval * 1.5, 5000);
	}
}

export interface Submission {
	/** `/v1/upload` or `/v1/fetch`. */
	path: string;
	/** A multipart form for an upload, an object for a fetch. */
	body: FormData | IDataObject;
	/** The caller asked for a queued job: hand back what the API says. */
	detached: boolean;
	waitTimeout: number;
}

/** Sends a file or a URL and returns the job, waiting for it unless detached. */
export async function submit(
	context: Context,
	submission: Submission,
	itemIndex?: number,
): Promise<IDataObject> {
	const multipart = typeof FormData !== 'undefined' && submission.body instanceof FormData;

	const response = await apiRequest(context, 'POST', submission.path, {
		// One key per call, so a retried request does not start a second job.
		headers: { 'Idempotency-Key': randomUUID() },
		body: submission.body,
		...(multipart ? {} : { json: true }),
	});

	const { status, body } = response;

	// The synchronous wait ran out but the job goes on: its ID is the ID of
	// the error.
	if (
		!submission.detached &&
		status === 504 &&
		body.code === 'job_timeout' &&
		typeof body.id === 'string'
	) {
		return await waitForJob(context, body.id, submission.waitTimeout, itemIndex);
	}

	if (status >= 400) {
		throw apiError(context, response, itemIndex);
	}

	const job = present(body);

	if (submission.detached || job.status === 'completed') {
		return job;
	}

	if (job.status === 'failed') {
		throw jobFailed(context, job, itemIndex);
	}

	return await waitForJob(context, String(job.id), submission.waitTimeout, itemIndex);
}

/**
 * Downloads the processed file of a completed job. The URL is a signed
 * storage link, so the API key is not sent.
 */
export async function download(
	context: Context,
	job: IDataObject,
	itemIndex?: number,
): Promise<IBinaryData> {
	if (job.status !== 'completed' || typeof job.url !== 'string' || job.url === '') {
		throw new NodeOperationError(
			context.getNode(),
			`Job ${String(job.id)} has no file to download: its status is "${String(job.status)}"`,
			{ itemIndex },
		);
	}

	const response = (await context.helpers.httpRequest({
		method: 'GET',
		url: job.url,
		encoding: 'arraybuffer',
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		timeout: REQUEST_TIMEOUT,
	})) as { statusCode: number; body: ArrayBuffer | Buffer };

	if (response.statusCode < 200 || response.statusCode >= 300) {
		throw new NodeOperationError(
			context.getNode(),
			`The processed file could not be downloaded (HTTP ${response.statusCode})`,
			{
				description: 'Download links work for 2 hours unless a storage connector is used.',
				itemIndex,
			},
		);
	}

	const output = (job.output ?? {}) as IDataObject;
	const name = typeof output.name === 'string' && output.name ? output.name : undefined;
	const mime = typeof output.mime === 'string' && output.mime ? output.mime : undefined;

	return await context.helpers.prepareBinaryData(
		Buffer.from(response.body as ArrayBuffer),
		name,
		mime,
	);
}
