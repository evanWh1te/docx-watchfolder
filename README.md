# docx-watchfolder

A lightweight, dockerized Node.js service that watches a directory for `.docx` files and automatically converts them to plain text or Markdown.

> **Disclaimer:** This project was generated with the assistance of Claude, an AI assistant made by Anthropic. Review all code before deploying to production.

---

## How it works

1. Drop a `.docx` file into the `watch/input/` directory.
2. The service detects the file, waits for it to finish writing, then converts it using [mammoth](https://github.com/mwilliamson/mammoth.js).
3. The converted file is written to `watch/output/` with the same base name and a `.txt` (or `.md`) extension.
4. The original `.docx` is moved to `watch/processed/`.
5. If conversion fails, the original is moved to `watch/failed/` and the error is logged — the watcher keeps running.

On startup, the service also processes any `.docx` files already present in the input directory (catch-up mode).

---

## Requirements

- Docker and Docker Compose (v2)

---

## Quick start

```bash
# Clone or copy the project, then build and start
docker compose up -d --build

# Drop a file
cp my-document.docx watch/input/

# Watch the logs
docker logs -f docx-watchfolder

# Find the converted output
ls watch/output/
```

---

## Directory structure

```
docx-watchfolder/
├── src/
│   └── index.js          # Watcher and conversion logic
├── watch/
│   ├── input/            # Drop .docx files here
│   ├── output/           # Converted files appear here
│   ├── processed/        # Originals moved here on success
│   └── failed/           # Originals moved here on failure
├── .env                  # Local configuration (not committed)
├── .env.example          # Template — copy to .env to get started
├── package.json
├── Dockerfile
├── docker-compose.yml
└── .dockerignore
```

The `watch/` subdirectories are mounted as Docker volumes, so their contents persist across container restarts.

---

## Configuration

Configuration is done via a `.env` file in the project root. Copy the example file to get started:

```bash
cp .env.example .env
```

| Variable        | Default           | Description                                      |
|-----------------|-------------------|--------------------------------------------------|
| `OUTPUT_FORMAT` | `txt`             | Output format: `txt` or `md`                     |
| `LOG_LEVEL`     | `info`            | Log verbosity: `debug`, `info`, `warn`, `error`  |
| `INPUT_DIR`     | `/watch/input`    | Path inside the container to watch               |
| `OUTPUT_DIR`    | `/watch/output`   | Path inside the container for converted output   |
| `PROCESSED_DIR` | `/watch/processed`| Path inside the container for processed originals|
| `FAILED_DIR`    | `/watch/failed`   | Path inside the container for failed originals   |

### Output formats

- **`txt`** — Extracts raw text using `mammoth.extractRawText()`. All formatting is stripped. Best for plain text pipelines or LLM ingestion where structure does not matter.
- **`md`** — Converts to Markdown using `mammoth.convertToMarkdown()`. Preserves heading hierarchy, lists, and emphasis. Better when document structure is meaningful.

After editing `.env`, restart the container to apply changes:

```bash
docker compose up -d
```

---

## Behavior details

- **Write stability:** The service uses chokidar's `awaitWriteFinish` option with a 2-second stabilization threshold. A file is not processed until it has stopped changing for at least 2 seconds, which prevents partial reads during large file uploads.
- **Duplicate output names:** If a file with the same name already exists in `watch/output/`, a numeric suffix is appended (e.g., `report-1.txt`, `report-2.txt`).
- **Ignored files:** Files whose names begin with `.` or `~` are silently ignored. This prevents processing temporary lock files created by applications like LibreOffice or Microsoft Word.
- **Concurrent files:** Multiple files can be processed concurrently. Each conversion runs independently.
- **Graceful shutdown:** On `SIGTERM` or `SIGINT`, the watcher stops accepting new files and waits for any in-progress conversions to complete before exiting.

---

## Development

To run the service locally outside of Docker (requires Node.js 20+):

```bash
npm install
INPUT_DIR=./watch/input OUTPUT_DIR=./watch/output \
PROCESSED_DIR=./watch/processed FAILED_DIR=./watch/failed \
node src/index.js
```

---

## Dependencies

| Package    | Purpose                            |
|------------|------------------------------------|
| `chokidar` | Cross-platform file system watcher |
| `mammoth`  | DOCX to text/Markdown conversion   |

No other runtime dependencies.
