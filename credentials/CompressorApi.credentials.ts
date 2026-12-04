import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

export class CompressorApi implements ICredentialType {
	name = 'compressorApi';

	displayName = 'Compressor API';

	icon: Icon = { light: 'file:../icons/compressor.svg', dark: 'file:../icons/compressor.dark.svg' };

	documentationUrl = 'https://compressor.app/docs/api/integrations/n8n';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description: 'Create one on the API Keys page of the Compressor dashboard',
		},
		{
			displayName: 'Webhook Signing Secret',
			name: 'webhookSecret',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description:
				'Only needed by the Compressor Trigger node, which uses it to check that a webhook really comes from Compressor. It is shown on the API Keys page of the dashboard.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.compressor.app',
			description: 'Address of the API. Change it only when told to by Compressor support.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/v1/account',
		},
	};
}
