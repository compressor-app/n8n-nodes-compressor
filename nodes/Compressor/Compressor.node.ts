import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import type { Fields, Json } from './options';
import { buildOptions, isDetached } from './options';
import { apiError, apiRequest, download, getJob, submit, waitForJob } from './transport';

const forCompress = { show: { resource: ['file'], operation: ['compress'] } };
const forJob = { show: { resource: ['job'], operation: ['get'] } };

const properties: INodeProperties[] = [
	{
		displayName: 'Resource',
		name: 'resource',
		type: 'options',
		noDataExpression: true,
		options: [
			{ name: 'Account', value: 'account' },
			{ name: 'File', value: 'file' },
			{ name: 'Job', value: 'job' },
		],
		default: 'file',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['file'] } },
		options: [
			{
				name: 'Compress',
				value: 'compress',
				description: 'Compress, convert or resize an image, video, audio file or document',
				action: 'Compress a file',
			},
		],
		default: 'compress',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['job'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				description: 'Read the status and result of a job',
				action: 'Get a job',
			},
		],
		default: 'get',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['account'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				description: 'Check the API key and read what is left of the quota',
				action: 'Get the account',
			},
		],
		default: 'get',
	},

	// File > Compress
	{
		displayName: 'Source',
		name: 'source',
		type: 'options',
		displayOptions: forCompress,
		options: [
			{
				name: 'Binary File',
				value: 'binary',
				description: 'A file from a previous node',
			},
			{
				name: 'URL',
				value: 'url',
				description: 'A file the API fetches from a public address',
			},
		],
		default: 'binary',
	},
	{
		displayName: 'Input Binary Field',
		name: 'binaryPropertyName',
		type: 'string',
		required: true,
		displayOptions: { show: { ...forCompress.show, source: ['binary'] } },
		default: 'data',
		hint: 'The name of the input field that holds the file',
	},
	{
		displayName: 'File URL',
		name: 'url',
		type: 'string',
		required: true,
		displayOptions: { show: { ...forCompress.show, source: ['url'] } },
		default: '',
		placeholder: 'https://example.com/photo.jpg',
	},
	{
		displayName: 'Compression Level',
		name: 'level',
		type: 'options',
		displayOptions: forCompress,
		options: [
			{ name: 'Default', value: '' },
			{ name: 'High', value: 'high', description: 'Smaller files with no visible loss' },
			{ name: 'Medium', value: 'medium', description: 'Closest to the original' },
			{ name: 'Ultra', value: 'ultra', description: 'The smallest files' },
		],
		default: '',
	},
	{
		displayName: 'Convert To',
		name: 'format',
		type: 'options',
		displayOptions: forCompress,
		options: [
			{ name: 'AVIF (Image)', value: 'avif' },
			{ name: 'JPEG (Image)', value: 'jpeg' },
			{ name: 'Keep the Format', value: '' },
			{ name: 'MP3 (Audio)', value: 'mp3' },
			{ name: 'MP4 (Video)', value: 'mp4' },
			{ name: 'Opus (Audio)', value: 'opus' },
			{ name: 'PDF (Document)', value: 'pdf' },
			{ name: 'PNG (Image)', value: 'png' },
			{ name: 'WebM (Video)', value: 'webm' },
			{ name: 'WebP (Image)', value: 'webp' },
		],
		default: '',
		description:
			'A format only applies to files of its own kind: WebP converts images and leaves other files as they are',
	},
	{
		displayName: 'Wait for Completion',
		name: 'wait',
		type: 'boolean',
		displayOptions: forCompress,
		default: true,
		description:
			'Whether to wait for the result. Turn off to queue the job and continue at once: the output is then a job ID, to use with Job > Get or the Compressor Trigger node.',
	},
	{
		displayName: 'Download Result',
		name: 'download',
		type: 'boolean',
		displayOptions: { show: { ...forCompress.show, wait: [true] } },
		default: true,
		description:
			'Whether to download the processed file into the output. Turn off to get its link only.',
	},
	{
		displayName: 'Put Output File in Field',
		name: 'outputBinaryPropertyName',
		type: 'string',
		required: true,
		displayOptions: { show: { ...forCompress.show, wait: [true], download: [true] } },
		default: 'data',
		hint: 'The name of the output field to put the processed file in',
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add option',
		displayOptions: forCompress,
		default: {},
		options: [
			{
				displayName: 'Additional API Options (JSON)',
				name: 'extra',
				type: 'json',
				default: '{}',
				description:
					'Any option of the API as a JSON object, merged over the fields of this node. Use it for what has no field here, such as a storage connector.',
			},
			{
				displayName: 'Background',
				name: 'background',
				type: 'string',
				default: '',
				placeholder: '#ffffff',
				description:
					'Padding for the Contain resize mode: a hex color, or "auto" or "blur" for images',
			},
			{
				displayName: 'File Name',
				name: 'fileName',
				type: 'string',
				default: '',
				description: 'Name to upload a binary file under. By default the name it already has.',
			},
			{
				displayName: 'Gravity',
				name: 'gravity',
				type: 'options',
				options: [
					{ name: 'Bottom', value: 'bottom' },
					{ name: 'Bottom Left', value: 'bottom-left' },
					{ name: 'Bottom Right', value: 'bottom-right' },
					{ name: 'Center', value: 'center' },
					{ name: 'Left', value: 'left' },
					{ name: 'Right', value: 'right' },
					{ name: 'Top', value: 'top' },
					{ name: 'Top Left', value: 'top-left' },
					{ name: 'Top Right', value: 'top-right' },
				],
				default: 'center',
				description: 'The part of an image kept by the Cover resize mode',
			},
			{
				displayName: 'Height',
				name: 'height',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1080,
				description: 'Target height of images and video, in pixels',
			},
			{
				displayName: 'Resize Mode',
				name: 'mode',
				type: 'options',
				options: [
					{ name: 'Auto', value: 'auto', description: 'Fit inside the size' },
					{
						name: 'Contain',
						value: 'contain',
						description: 'Fit inside the size and pad the rest',
					},
					{ name: 'Cover', value: 'cover', description: 'Fill the size and crop the rest' },
					{ name: 'Exact', value: 'exact', description: 'Stretch to the size (video only)' },
				],
				default: 'auto',
			},
			{
				displayName: 'Video Codec',
				name: 'codec',
				type: 'options',
				options: [
					{ name: 'AV1 (MP4)', value: 'av1' },
					{ name: 'H.264 (MP4)', value: 'h264' },
					{ name: 'VP8 (WebM)', value: 'vp8' },
					{ name: 'VP9 (WebM)', value: 'vp9' },
				],
				default: 'h264',
			},
			{
				displayName: 'Wait Timeout',
				name: 'waitTimeout',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 900,
				description: 'How long to wait for a job that takes longer than one request, in seconds',
			},
			{
				displayName: 'Webhook URL',
				name: 'webhookUrl',
				type: 'string',
				default: '',
				placeholder: 'https://your-n8n.example.com/webhook/…',
				description:
					'Address the API sends the result to when the job is done, such as the production URL of a Compressor Trigger node. The node then continues at once, without waiting.',
			},
			{
				displayName: 'Width',
				name: 'width',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 1920,
				description: 'Target width of images and video, in pixels',
			},
		],
	},

	// Job > Get
	{
		displayName: 'Job ID',
		name: 'jobId',
		type: 'string',
		required: true,
		displayOptions: forJob,
		default: '',
	},
	{
		displayName: 'Wait for Completion',
		name: 'wait',
		type: 'boolean',
		displayOptions: forJob,
		default: false,
		description: 'Whether to wait until the job is finished. A job that failed is then an error.',
	},
	{
		displayName: 'Download Result',
		name: 'download',
		type: 'boolean',
		displayOptions: forJob,
		default: false,
		description: 'Whether to download the processed file into the output when the job is completed',
	},
	{
		displayName: 'Put Output File in Field',
		name: 'outputBinaryPropertyName',
		type: 'string',
		required: true,
		displayOptions: { show: { ...forJob.show, download: [true] } },
		default: 'data',
		hint: 'The name of the output field to put the processed file in',
	},
	{
		displayName: 'Wait Timeout',
		name: 'waitTimeout',
		type: 'number',
		typeOptions: { minValue: 1 },
		displayOptions: { show: { ...forJob.show, wait: [true] } },
		default: 900,
		description: 'How long to wait for the job, in seconds',
	},
];

export class Compressor implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Compressor',
		name: 'compressor',
		icon: {
			light: 'file:../../icons/compressor.svg',
			dark: 'file:../../icons/compressor.dark.svg',
		},
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Compress, convert and resize images, video, audio and documents',
		defaults: {
			name: 'Compressor',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'compressorApi', required: true }],
		properties,
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const results: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const result: INodeExecutionData = { json: {}, pairedItem: { item: i } };

				if (resource === 'file' && operation === 'compress') {
					await compress.call(this, i, result);
				} else if (resource === 'job' && operation === 'get') {
					const id = (this.getNodeParameter('jobId', i) as string).trim();

					if (!id) {
						throw new NodeOperationError(this.getNode(), 'The job ID is empty', { itemIndex: i });
					}

					const wait = this.getNodeParameter('wait', i, false) as boolean;
					const timeout = this.getNodeParameter('waitTimeout', i, 900) as number;
					let job = await getJob(this, id, i);

					if (wait && job.status !== 'completed') {
						job = await waitForJob(this, id, timeout, i);
					}

					result.json = job;

					if (this.getNodeParameter('download', i, false) && job.status === 'completed') {
						const field = this.getNodeParameter('outputBinaryPropertyName', i, 'data') as string;

						result.binary = { [field]: await download(this, job, i) };
					}
				} else if (resource === 'account' && operation === 'get') {
					const response = await apiRequest(this, 'GET', '/v1/account');

					if (response.status >= 400) {
						throw apiError(this, response, i);
					}

					result.json = response.body;
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`Unknown operation: ${resource} > ${operation}`,
						{ itemIndex: i },
					);
				}

				results.push(result);
			} catch (error) {
				if (this.continueOnFail()) {
					results.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});

					continue;
				}

				// Errors of the API and of the fields already say what went wrong.
				if (error instanceof NodeApiError || error instanceof NodeOperationError) {
					error.context.itemIndex ??= i;
				}

				throw error instanceof NodeApiError
					? error
					: new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [results];
	}
}

async function compress(
	this: IExecuteFunctions,
	i: number,
	result: INodeExecutionData,
): Promise<void> {
	const source = this.getNodeParameter('source', i) as string;
	const wait = this.getNodeParameter('wait', i, true) as boolean;
	const extras = this.getNodeParameter('options', i, {}) as IDataObject;

	const fields: Fields = {
		level: this.getNodeParameter('level', i, '') as string,
		format: this.getNodeParameter('format', i, '') as string,
		codec: extras.codec as string | undefined,
		width: extras.width as number | undefined,
		height: extras.height as number | undefined,
		mode: extras.mode as string | undefined,
		gravity: extras.gravity as string | undefined,
		background: extras.background as string | undefined,
		webhookUrl: ((extras.webhookUrl as string | undefined) ?? '').trim(),
		async: !wait,
		extra: readExtra.call(this, extras.extra, i),
	};

	const waitTimeout = (extras.waitTimeout as number | undefined) ?? 900;
	let options: Json;
	let job: IDataObject;

	const build = (name: string): Json => {
		try {
			return buildOptions(fields, name);
		} catch (error) {
			throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
		}
	};

	if (source === 'url') {
		const url = (this.getNodeParameter('url', i) as string).trim();

		if (!/^https?:\/\//i.test(url)) {
			throw new NodeOperationError(
				this.getNode(),
				'The file URL must start with http:// or https://',
				{
					itemIndex: i,
				},
			);
		}

		options = build(url);

		job = await submit(
			this,
			{
				path: '/v1/fetch',
				body: { ...options, url } as IDataObject,
				detached: isDetached(options),
				waitTimeout,
			},
			i,
		);
	} else {
		const field = this.getNodeParameter('binaryPropertyName', i) as string;
		const binary = this.helpers.assertBinaryData(i, field);
		const buffer = await this.helpers.getBinaryDataBuffer(i, field);
		const name =
			((extras.fileName as string | undefined) ?? '').trim() || binary.fileName || 'file';

		options = build(name);

		const form = new FormData();

		// A plain field, not a file part: the API reads the options from it.
		form.append('data', JSON.stringify(options));
		form.append(
			'file',
			new Blob([buffer], { type: binary.mimeType || 'application/octet-stream' }),
			name,
		);

		job = await submit(
			this,
			{ path: '/v1/upload', body: form, detached: isDetached(options), waitTimeout },
			i,
		);
	}

	result.json = job;

	if (
		!isDetached(options) &&
		job.status === 'completed' &&
		typeof job.url === 'string' &&
		this.getNodeParameter('download', i, true)
	) {
		const field = this.getNodeParameter('outputBinaryPropertyName', i, 'data') as string;

		result.binary = { [field]: await download(this, job, i) };
	}
}

function readExtra(this: IExecuteFunctions, value: unknown, i: number): Json | undefined {
	if (value === undefined || value === null || value === '') {
		return undefined;
	}

	let parsed = value;

	if (typeof value === 'string') {
		try {
			parsed = JSON.parse(value);
		} catch (error) {
			throw new NodeOperationError(
				this.getNode(),
				`Additional API Options is not valid JSON: ${(error as Error).message}`,
				{ itemIndex: i },
			);
		}
	}

	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		throw new NodeOperationError(this.getNode(), 'Additional API Options must be a JSON object', {
			itemIndex: i,
		});
	}

	return Object.keys(parsed).length > 0 ? (parsed as Json) : undefined;
}
