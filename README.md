# n8n-nodes-compressor

[![npm](https://img.shields.io/npm/v/n8n-nodes-compressor.svg)](https://www.npmjs.com/package/n8n-nodes-compressor) [![CI](https://github.com/compressor-app/n8n-nodes-compressor/actions/workflows/ci.yml/badge.svg)](https://github.com/compressor-app/n8n-nodes-compressor/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An [n8n](https://n8n.io) community node for [Compressor](https://compressor.app): compress, convert and resize images, video, audio and documents inside your workflows.

Overview, examples and recipes: [compressor.app/integrations/n8n](https://compressor.app/integrations/n8n)

- **Compressor** takes a file from a previous node, or a URL, and returns the smaller file.
- **Compressor Trigger** starts a workflow when a job is finished, for files that take long.

The Compressor node also works as a tool for AI agents.

## Installation

In n8n, open **Settings > Community Nodes**, select **Install** and enter:

```
n8n-nodes-compressor
```

On a self-hosted instance without that page, see the [n8n guide to installing community nodes](https://docs.n8n.io/integrations/community-nodes/installation/).

## Credentials

Create a **Compressor API** credential with:

| Field | Value |
| --- | --- |
| API Key | An API key of your account. Create one on the [API Keys](https://app.compressor.app/api/keys) page of the dashboard. |
| Webhook Signing Secret | Only for the Compressor Trigger node. It is shown on the same page. |
| Base URL | Leave as it is. |

n8n checks the key when you save the credential.

## Compress a File

Add the **Compressor** node after a node that outputs a file, such as *Read/Write Files from Disk*, *HTTP Request*, *Google Drive* or *S3*. With the default settings it compresses the file in the `data` field and puts the result back into `data`.

| Field | What it does |
| --- | --- |
| Source | **Binary File** uploads a file from a previous node. **URL** lets the API fetch a public address itself, which is faster for large files. |
| Compression Level | Medium, High or Ultra. Default leaves the choice to the API. |
| Convert To | JPEG, PNG, WebP or AVIF for images, MP4 or WebM for video, MP3 or Opus for audio, PDF for documents. A format only applies to files of its own kind, so WebP converts the images in a mixed batch and leaves the rest as they are. |
| Wait for Completion | On by default. Turn off to queue the job and continue at once. |
| Download Result | On by default. Turn off to get the link of the result without the file. |

Under **Options**:

| Option | What it does |
| --- | --- |
| Width, Height | Resize images and video. Give one to keep the proportions. |
| Resize Mode | Auto fits inside the size, Cover crops, Contain pads, Exact stretches (video). |
| Gravity | The part of an image kept by Cover. |
| Background | Padding for Contain: a hex color, or `auto` or `blur` for images. |
| Video Codec | H.264 or AV1 for MP4, VP8 or VP9 for WebM. |
| File Name | Name to upload a binary file under. |
| Webhook URL | Where the API sends the result. The node then continues without waiting. |
| Wait Timeout | How long to wait for a long job, in seconds. 900 by default. |
| Additional API Options (JSON) | Any [option of the API](https://compressor.app/docs/api), merged over the fields above. |

The output of the node is the job:

```json
{
  "id": "job_…",
  "status": "completed",
  "url": "https://…/photo.webp",
  "input": { "name": "photo.png", "type": "image", "format": "png", "mime": "image/png", "size": 482113 },
  "output": { "name": "photo.webp", "type": "image", "format": "webp", "mime": "image/webp", "size": 61240 },
  "saved_bytes": 420873,
  "saved_percent": 87.3
}
```

The link in `url` works for 2 hours, unless the result goes to your own storage.

### Options Without a Field

Everything the API accepts can be sent through **Additional API Options (JSON)**. To write the result to your own bucket through a storage connector:

```json
{
  "store": { "id": "your-connector-id", "bucket": "media", "path": "images/photo.webp" }
}
```

## Other Operations

- **Job > Get** reads a job by its ID. It can wait for the job and download the result.
- **Account > Get** returns the account of the API key and what is left of the quota.

## Long Jobs

A large video can take minutes. By default the node waits, polling the job until it is done. To not keep an execution open that long, use a webhook:

1. Create a second workflow that starts with the **Compressor Trigger** node, and activate it.
2. Copy the **Production URL** of the trigger.
3. In the Compressor node of the first workflow, add the option **Webhook URL** and paste it.

The first workflow now ends as soon as the job is queued, and the second one runs when the job is finished, with the job as its input. Turn on **Download Result** in the trigger to get the file as well.

The trigger checks the signature of every delivery with the webhook signing secret from the credentials, answers `401` to anything it cannot verify, and ignores a delivery it has already seen.

## Errors

When the API refuses a request or a job fails, the node fails with the message of the API. The description holds the error code, the request ID and, for invalid options, each field that is wrong. Turn on **Continue On Fail** in the settings of the node to get an item with an `error` field instead.

## Compatibility

Built against n8n 2 and tested with n8n 2.50. The package has no runtime dependencies.

## Development

```bash
npm install
npm run dev     # n8n with the node loaded, rebuilt on change
npm test        # build, then the tests
npm run lint
```

## Resources

- [Compressor and n8n](https://compressor.app/docs/api/integrations/n8n)
- [Compressor API documentation](https://compressor.app/docs/api)
- [n8n community nodes](https://docs.n8n.io/integrations/#community-nodes)

## License

[MIT](LICENSE)
