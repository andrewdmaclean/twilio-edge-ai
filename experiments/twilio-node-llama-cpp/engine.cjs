// In-process CPU inference. No source builds, model downloads, or external inference.
let pending;

exports.load = async function load(modelPath) {
  if (pending) return pending;
  pending = (async () => {
    const { getLlama, LlamaChatSession } = await import('node-llama-cpp');
    // The published arm64 Mac binary includes Metal; gpuLayers: 0 below keeps inference on CPU.
    const llama = await getLlama({ gpu: process.platform === 'darwin' ? 'metal' : false, build: 'never', skipDownload: true,
      maxThreads: 1, ramPadding: 0, progressLogs: false });
    const model = await llama.loadModel({ modelPath, gpuLayers: 0 });
    const context = await model.createContext({ contextSize: 512, sequences: 1,
      batchSize: 64, threads: 1 });
    return { llama, model, context, sequence: context.getSequence(), LlamaChatSession };
  })();
  try { return await pending; } catch (error) { pending = undefined; throw error; }
};

exports.complete = async function complete(state, { prompt, systemPrompt, maxTokens = 24, deadlineMs = 7000, schema }) {
  const session = new state.LlamaChatSession({ contextSequence: state.sequence,
    systemPrompt, autoDisposeSequence: false });
  try {
    const grammar = schema ? await state.llama.createGrammarForJsonSchema(schema) : undefined;
    const started = performance.now();
    const result = await session.promptWithMeta(prompt, { maxTokens, temperature: 0.2,
      topK: 20, topP: 0.9, seed: 42, grammar, signal: AbortSignal.timeout(deadlineMs) });
    return { text: result.responseText, stopReason: result.stopReason,
      elapsedMs: performance.now() - started };
  } finally {
    session.dispose({ disposeSequence: false });
    await state.sequence.clearHistory();
  }
};
