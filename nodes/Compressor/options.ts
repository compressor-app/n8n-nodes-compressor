// From the fields of the node to the options object of the API.
//
// The API takes one object per kind of file (image, video, audio, document)
// and uses the one that matches what it detects. The node has one set of
// fields for all kinds, so each field goes to the kinds it is valid for.

export type Kind = 'image' | 'video' | 'audio' | 'document';

export type Json = Record<string, unknown>;

const KINDS: Kind[] = ['image', 'video', 'audio', 'document'];

const EXTENSIONS: Record<Kind, string[]> = {
	image: [
		'jpg',
		'jpeg',
		'png',
		'gif',
		'webp',
		'avif',
		'heic',
		'heif',
		'tif',
		'tiff',
		'bmp',
		'svg',
		'ico',
		'jxl',
		'psd',
	],
	video: [
		'mp4',
		'mov',
		'webm',
		'mkv',
		'avi',
		'm4v',
		'wmv',
		'flv',
		'mpg',
		'mpeg',
		'3gp',
		'ogv',
		'ts',
		'mts',
	],
	audio: ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus', 'wma', 'aiff', 'aif'],
	document: [
		'pdf',
		'doc',
		'docx',
		'xls',
		'xlsx',
		'ppt',
		'pptx',
		'odt',
		'ods',
		'odp',
		'rtf',
		'pages',
		'numbers',
		'key',
	],
};

const FORMATS: Record<string, Kind> = {
	jpeg: 'image',
	png: 'image',
	webp: 'image',
	avif: 'image',
	mp4: 'video',
	webm: 'video',
	mp3: 'audio',
	opus: 'audio',
	pdf: 'document',
};

const CODECS: Record<string, string[]> = {
	mp4: ['h264', 'av1'],
	webm: ['vp8', 'vp9'],
};

/** The kind of a file, guessed from its name or URL. The API decides from the content. */
export function kindOf(name: string): Kind | null {
	const path = name.split(/[?#]/)[0];
	const match = /\.([a-z0-9]+)$/i.exec(path);

	if (!match) {
		return null;
	}

	const extension = match[1].toLowerCase();

	for (const kind of KINDS) {
		if (EXTENSIONS[kind].includes(extension)) {
			return kind;
		}
	}

	return null;
}

export interface Fields {
	/** `medium`, `high` or `ultra`. Empty for the default of the API. */
	level?: string;
	/** Output format, such as `webp`. Empty to keep the format. */
	format?: string;
	codec?: string;
	width?: number;
	height?: number;
	mode?: string;
	gravity?: string;
	background?: string;
	webhookUrl?: string;
	/** Queue the job and return at once. */
	async?: boolean;
	/** Options of the API as an object, merged over everything else. */
	extra?: Json;
}

/** A problem with the fields that the user can fix. */
export class OptionsError extends Error {}

/** Builds the options of one file. `name` is its file name or URL. */
export function buildOptions(fields: Fields, name: string): Json {
	const format = fields.format || undefined;
	const formatKind = format ? FORMATS[format] : undefined;

	if (format && !formatKind) {
		throw new OptionsError(
			`Cannot convert to "${format}". Formats: ${Object.keys(FORMATS).join(', ')}`,
		);
	}

	const codec = fields.codec || undefined;

	if (codec && format && formatKind === 'video' && !CODECS[format].includes(codec)) {
		throw new OptionsError(
			`The ${codec} codec does not go with ${format}: use ${CODECS[format].join(' or ')}`,
		);
	}

	const width = size('Width', fields.width);
	const height = size('Height', fields.height);
	const guessed = kindOf(name);
	const options: Json = {};

	// When the name tells the kind of the file, only that kind is sent.
	for (const kind of KINDS.filter((candidate) => !guessed || candidate === guessed)) {
		const section: Json = {};

		if (fields.level) {
			section.compression = fields.level;
		}

		const output: Json = {};

		if (format && formatKind === kind) {
			output.format = format;
		}

		if (kind === 'video' && codec) {
			output.codec = codec;
		}

		if (Object.keys(output).length > 0) {
			section.output = output;
		}

		if ((kind === 'image' || kind === 'video') && (width !== undefined || height !== undefined)) {
			const resize: Json = {};

			if (width !== undefined) {
				resize.width = width;
			}

			if (height !== undefined) {
				resize.height = height;
			}

			// `exact` is a video mode; an image is fitted inside instead.
			if (fields.mode && !(kind === 'image' && fields.mode === 'exact')) {
				resize.mode = fields.mode;
			}

			if (kind === 'image' && fields.gravity) {
				resize.gravity = fields.gravity;
			}

			// Video padding is a colour: `auto` and `blur` are for images.
			if (fields.background && (kind === 'image' || /^#?[0-9a-f]{3,8}$/i.test(fields.background))) {
				resize.background = fields.background;
			}

			section.resize = resize;
		}

		if (Object.keys(section).length > 0) {
			options[kind] = section;
		}
	}

	if (fields.webhookUrl) {
		options.webhook = { url: fields.webhookUrl };
	}

	if (fields.async) {
		options.async = true;
	}

	return fields.extra ? merge(options, fields.extra) : options;
}

/** Whether the API answers with a queued job instead of a result. */
export function isDetached(options: Json): boolean {
	return options.async === true || (options.webhook !== undefined && options.webhook !== null);
}

function size(label: string, value: number | undefined): number | undefined {
	if (value === undefined || value === null || value === 0) {
		return undefined;
	}

	if (!Number.isInteger(value) || value < 1) {
		throw new OptionsError(`${label} must be a whole number of pixels, 1 or more`);
	}

	return value;
}

function isObject(value: unknown): value is Json {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function merge(base: Json, over: Json): Json {
	const result: Json = { ...base };

	for (const [key, value] of Object.entries(over)) {
		const current = result[key];

		result[key] = isObject(current) && isObject(value) ? merge(current, value) : value;
	}

	return result;
}
