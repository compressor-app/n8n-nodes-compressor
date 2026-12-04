import type {
	IDataObject,
	IHookFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { signatureProblem } from './signature';
import { download, present } from './transport';

/** How many delivery IDs are remembered to drop repeated deliveries. */
const REMEMBERED = 200;

export class CompressorTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Compressor Trigger',
		name: 'compressorTrigger',
		icon: {
			light: 'file:../../icons/compressor.svg',
			dark: 'file:../../icons/compressor.dark.svg',
		},
		group: ['trigger'],
		version: [1],
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when a Compressor job is finished',
		defaults: {
			name: 'Compressor Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'compressorApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'Copy the production webhook URL above into the Webhook URL option of the Compressor node that starts the job. The Compressor credentials need the webhook signing secret of your account.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: [
					{ name: 'Job Completed', value: 'completed' },
					{ name: 'Job Failed', value: 'failed' },
				],
				default: ['completed', 'failed'],
				required: true,
			},
			{
				displayName: 'Download Result',
				name: 'download',
				type: 'boolean',
				default: false,
				description: 'Whether to download the processed file of a completed job into the output',
			},
			{
				displayName: 'Put Output File in Field',
				name: 'outputBinaryPropertyName',
				type: 'string',
				required: true,
				displayOptions: { show: { download: [true] } },
				default: 'data',
				hint: 'The name of the output field to put the processed file in',
			},
		],
	};

	// The webhook is not registered with the API: its URL is sent with each job.
	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const response = this.getResponseObject();
		const credentials = await this.getCredentials('compressorApi');
		const secret = String(credentials.webhookSecret ?? '');

		if (!secret) {
			throw new NodeOperationError(
				this.getNode(),
				'The Compressor credentials have no webhook signing secret',
				{ description: 'It is shown on the API Keys page of the Compressor dashboard.' },
			);
		}

		const header = request.headers['compressor-signature'];
		const problem = signatureProblem(
			request.rawBody ?? '',
			Array.isArray(header) ? header[0] : header,
			secret,
		);

		if (problem) {
			response.status(401).send(problem).end();

			return { noWebhookResponse: true };
		}

		const job = present(this.getBodyData());
		const events = this.getNodeParameter('events', []) as string[];

		if (typeof job.id !== 'string' || !events.includes(String(job.status))) {
			return {};
		}

		// The API repeats a delivery it got no answer to.
		const delivery = request.headers['compressor-delivery'];

		if (typeof delivery === 'string' && delivery) {
			const data = this.getWorkflowStaticData('node');
			const seen = (data.deliveries as string[] | undefined) ?? [];

			if (seen.includes(delivery)) {
				return {};
			}

			data.deliveries = [...seen, delivery].slice(-REMEMBERED);
		}

		const item: INodeExecutionData = { json: job as IDataObject };

		if (this.getNodeParameter('download', false) && job.status === 'completed' && job.url) {
			const field = this.getNodeParameter('outputBinaryPropertyName', 'data') as string;

			item.binary = { [field]: await download(this, job) };
		}

		return { workflowData: [[item]] };
	}
}
