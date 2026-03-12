'use strict';

const chokidar = require('chokidar');
const mammoth = require('mammoth');
const fs = require('fs');
const path = require('path');

// --- Configuration ---
const INPUT_DIR = process.env.INPUT_DIR || '/watch/input';
const OUTPUT_DIR = process.env.OUTPUT_DIR || '/watch/output';
const PROCESSED_DIR = process.env.PROCESSED_DIR || '/watch/processed';
const FAILED_DIR = process.env.FAILED_DIR || '/watch/failed';
const OUTPUT_FORMAT = (process.env.OUTPUT_FORMAT || 'txt').toLowerCase();
const LOG_LEVEL = (process.env.LOG_LEVEL || 'info').toLowerCase();

if (!['txt', 'md'].includes(OUTPUT_FORMAT)) {
  log('error', `Invalid OUTPUT_FORMAT "${OUTPUT_FORMAT}". Must be "txt" or "md". Defaulting to "txt".`);
}
const outputExt = OUTPUT_FORMAT === 'md' ? '.md' : '.txt';

// --- Logging ---
function log(level, message) {
  const levels = { error: 0, warn: 1, info: 2, debug: 3 };
  if (levels[level] <= levels[LOG_LEVEL]) {
    const ts = new Date().toISOString();
    console.log(`[${ts}] [${level.toUpperCase().padEnd(5)}] ${message}`);
  }
}

// --- Directory helpers ---
function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    log('info', `Created directory: ${dir}`);
  }
}

// fs.renameSync fails across separate Docker volume mounts (EXDEV).
// Copy then delete works regardless of whether src and dest are on the same device.
function moveFile(src, dest) {
  fs.copyFileSync(src, dest);
  fs.unlinkSync(src);
}

function isDocx(filePath) {
  return path.extname(filePath).toLowerCase() === '.docx';
}

function isIgnored(filePath) {
  const base = path.basename(filePath);
  return base.startsWith('.') || base.startsWith('~');
}

// Returns a unique output path, appending -1, -2, etc. if needed.
function resolveOutputPath(basename) {
  const name = path.basename(basename, path.extname(basename));
  let candidate = path.join(OUTPUT_DIR, `${name}${outputExt}`);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(OUTPUT_DIR, `${name}-${counter}${outputExt}`);
    counter++;
  }
  return candidate;
}

// --- Conversion ---
const inProgress = new Set();

async function convertFile(filePath) {
  if (inProgress.has(filePath)) {
    log('debug', `Already processing: ${filePath} — skipping`);
    return;
  }
  inProgress.add(filePath);

  const filename = path.basename(filePath);
  log('info', `Processing started: ${filename}`);

  try {
    // Verify the file still exists (may have been moved already)
    if (!fs.existsSync(filePath)) {
      log('warn', `File no longer exists, skipping: ${filename}`);
      return;
    }

    let content;
    if (OUTPUT_FORMAT === 'md') {
      const result = await mammoth.convertToMarkdown({ path: filePath });
      content = result.value;
      if (result.messages.length > 0) {
        result.messages.forEach((m) => log('debug', `mammoth [${m.type}]: ${m.message}`));
      }
    } else {
      const result = await mammoth.extractRawText({ path: filePath });
      content = result.value;
      if (result.messages.length > 0) {
        result.messages.forEach((m) => log('debug', `mammoth [${m.type}]: ${m.message}`));
      }
    }

    const outputPath = resolveOutputPath(filename);
    fs.writeFileSync(outputPath, content, 'utf8');
    log('info', `Conversion complete: ${filename} → ${path.basename(outputPath)}`);

    // Move original to processed/
    const dest = path.join(PROCESSED_DIR, filename);
    moveFile(filePath, dest);
    log('info', `Moved to processed: ${filename}`);

  } catch (err) {
    log('error', `Conversion failed for ${filename}: ${err.message}`);
    try {
      if (fs.existsSync(filePath)) {
        const dest = path.join(FAILED_DIR, filename);
        moveFile(filePath, dest);
        log('warn', `Moved to failed: ${filename}`);
      }
    } catch (moveErr) {
      log('error', `Could not move ${filename} to failed/: ${moveErr.message}`);
    }
  } finally {
    inProgress.delete(filePath);
  }
}

// --- Startup catch-up ---
function processExisting() {
  const files = fs.readdirSync(INPUT_DIR);
  const docxFiles = files.filter(
    (f) => isDocx(f) && !isIgnored(f)
  );
  if (docxFiles.length === 0) {
    log('info', 'No existing .docx files found in input directory.');
    return;
  }
  log('info', `Found ${docxFiles.length} existing .docx file(s) — processing now.`);
  for (const f of docxFiles) {
    convertFile(path.join(INPUT_DIR, f));
  }
}

// --- Watcher ---
function startWatcher() {
  const watcher = chokidar.watch(INPUT_DIR, {
    ignored: (filePath) => {
      // chokidar calls this for directories too; only ignore non-docx files, not dirs
      const base = path.basename(filePath);
      if (base === path.basename(INPUT_DIR)) return false; // don't ignore the root watch dir
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) return false;
      return isIgnored(filePath) || !isDocx(filePath);
    },
    persistent: true,
    ignoreInitial: true, // we handle existing files manually above
    awaitWriteFinish: {
      stabilityThreshold: 2000,
      pollInterval: 500,
    },
  });

  watcher.on('add', (filePath) => {
    log('info', `Detected new file: ${path.basename(filePath)}`);
    convertFile(filePath);
  });

  watcher.on('error', (err) => {
    log('error', `Watcher error: ${err.message}`);
  });

  log('info', 'Watching for new .docx files...');
  return watcher;
}

// --- Graceful shutdown ---
function setupShutdown(watcher) {
  async function shutdown(signal) {
    log('info', `Received ${signal}. Shutting down...`);
    await watcher.close();

    // Wait for any in-progress conversions
    if (inProgress.size > 0) {
      log('info', `Waiting for ${inProgress.size} in-progress conversion(s) to finish...`);
      await new Promise((resolve) => {
        const interval = setInterval(() => {
          if (inProgress.size === 0) {
            clearInterval(interval);
            resolve();
          }
        }, 200);
      });
    }

    log('info', 'Shutdown complete.');
    process.exit(0);
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

// --- Main ---
function main() {
  // Ensure all required directories exist
  [INPUT_DIR, OUTPUT_DIR, PROCESSED_DIR, FAILED_DIR].forEach(ensureDir);

  // Log startup config
  const existingCount = fs.readdirSync(INPUT_DIR).filter(
    (f) => isDocx(f) && !isIgnored(f)
  ).length;

  log('info', '=== docx-watchfolder starting ===');
  log('info', `  Input dir:     ${INPUT_DIR}`);
  log('info', `  Output dir:    ${OUTPUT_DIR}`);
  log('info', `  Processed dir: ${PROCESSED_DIR}`);
  log('info', `  Failed dir:    ${FAILED_DIR}`);
  log('info', `  Output format: ${OUTPUT_FORMAT} (${outputExt})`);
  log('info', `  Log level:     ${LOG_LEVEL}`);
  log('info', `  Files in input: ${existingCount}`);

  // Process any files already present
  processExisting();

  // Start watching for new files
  const watcher = startWatcher();
  setupShutdown(watcher);
}

main();
