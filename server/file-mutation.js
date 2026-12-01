// The proxy and the Next routes run in the same Node process.
const key = Symbol.for('smart-notes.file-mutation-queues');
const queues = globalThis[key] ??= new Map();

async function withFileMutation(filePath, operation) {
  const pathKey = process.platform === 'win32' ? filePath.toLowerCase() : filePath;
  const previous = queues.get(pathKey) ?? Promise.resolve();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const queued = previous.then(() => gate);
  queues.set(pathKey, queued);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (queues.get(pathKey) === queued) queues.delete(pathKey);
  }
}

function resetFileMutationQueuesForTesting() {
  queues.clear();
}

module.exports = { withFileMutation, resetFileMutationQueuesForTesting };
