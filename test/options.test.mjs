import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildOptions, isDetached, kindOf } = require('../dist/nodes/Compressor/options.js');

test('no fields give no options', () => {
	assert.deepEqual(buildOptions({ level: '', format: '' }, 'photo.png'), {});
});

test('the kind of a file comes from its name or URL', () => {
	assert.equal(kindOf('photo.JPG'), 'image');
	assert.equal(kindOf('https://example.com/a/clip.mp4?token=1.2#t'), 'video');
	assert.equal(kindOf('song.flac'), 'audio');
	assert.equal(kindOf('report.docx'), 'document');
	assert.equal(kindOf('file'), null);
	assert.equal(kindOf('archive.zip'), null);
});

test('the level goes to the kind of the file', () => {
	assert.deepEqual(buildOptions({ level: 'ultra' }, 'photo.png'), {
		image: { compression: 'ultra' },
	});
});

test('without a known name the level goes to every kind', () => {
	assert.deepEqual(buildOptions({ level: 'medium' }, 'file'), {
		image: { compression: 'medium' },
		video: { compression: 'medium' },
		audio: { compression: 'medium' },
		document: { compression: 'medium' },
	});
});

test('a format only applies to files of its kind', () => {
	assert.deepEqual(buildOptions({ format: 'webp' }, 'photo.png'), {
		image: { output: { format: 'webp' } },
	});

	assert.deepEqual(buildOptions({ format: 'webp' }, 'clip.mov'), {});

	assert.deepEqual(buildOptions({ format: 'webp' }, 'file'), {
		image: { output: { format: 'webp' } },
	});
});

test('resizing goes to images and video, each with its own modes', () => {
	const fields = { width: 800, height: 600, mode: 'exact', gravity: 'top', background: 'blur' };

	assert.deepEqual(buildOptions(fields, 'photo.png'), {
		image: { resize: { width: 800, height: 600, gravity: 'top', background: 'blur' } },
	});

	assert.deepEqual(buildOptions(fields, 'clip.mp4'), {
		video: { resize: { width: 800, height: 600, mode: 'exact' } },
	});

	assert.deepEqual(buildOptions({ width: 800 }, 'song.mp3'), {});
});

test('the mode, gravity and background need a size', () => {
	assert.deepEqual(
		buildOptions({ mode: 'cover', gravity: 'top', background: '#fff' }, 'photo.png'),
		{},
	);
});

test('a codec goes to video and must fit the format', () => {
	assert.deepEqual(buildOptions({ format: 'webm', codec: 'vp9' }, 'clip.mov'), {
		video: { output: { format: 'webm', codec: 'vp9' } },
	});

	assert.throws(() => buildOptions({ format: 'webm', codec: 'h264' }, 'clip.mov'), /vp8 or vp9/);
	assert.deepEqual(buildOptions({ format: 'webp', codec: 'h264' }, 'photo.png'), {
		image: { output: { format: 'webp' } },
	});
});

test('bad values are refused before a request is made', () => {
	assert.throws(() => buildOptions({ format: 'gif' }, 'photo.png'), /Cannot convert to "gif"/);
	assert.throws(() => buildOptions({ width: 1.5 }, 'photo.png'), /Width must be a whole number/);
	assert.throws(() => buildOptions({ height: -2 }, 'photo.png'), /Height must be a whole number/);
});

test('the webhook and async make a job detached', () => {
	const options = buildOptions({ webhookUrl: 'https://example.com/hook' }, 'photo.png');

	assert.deepEqual(options, { webhook: { url: 'https://example.com/hook' } });
	assert.equal(isDetached(options), true);
	assert.equal(isDetached(buildOptions({ async: true }, 'photo.png')), true);
	assert.equal(isDetached(buildOptions({ level: 'high' }, 'photo.png')), false);
});

test('additional options are merged over the fields', () => {
	const options = buildOptions(
		{
			level: 'high',
			format: 'webp',
			extra: { image: { output: { quality: 80 } }, store: { id: 'st_1', bucket: 'media' } },
		},
		'photo.png',
	);

	assert.deepEqual(options, {
		image: { compression: 'high', output: { format: 'webp', quality: 80 } },
		store: { id: 'st_1', bucket: 'media' },
	});
});
