// Depth map for one image, in its own short-lived process so the model's
// memory (about 250 MB) is returned as soon as it is done (docs/decisions/0034).
//
//   node parallax-depth.mjs <model> <cache-dir> <input-image> <output-png>
//   node parallax-depth.mjs <model> <cache-dir> --prefetch
//
// Plain JavaScript, so it runs under node directly in the worker, in tests and
// in the Docker build. The model comes from Hugging Face on first use and is
// kept in <cache-dir>; the Docker image downloads it while building.
import { env, pipeline } from '@huggingface/transformers';

const [model, cacheDir, input, output] = process.argv.slice(2);
if (!model || !cacheDir || !input) {
  console.error('usage: parallax-depth.mjs <model> <cache-dir> <input-image> <output-png> | --prefetch');
  process.exit(2);
}
env.cacheDir = cacheDir;

const estimate = await pipeline('depth-estimation', model, {
  dtype: 'fp32',
  // Without these, onnxruntime reserves about 600 MB; with them about 250 MB.
  session_options: { enableCpuMemArena: false, enableMemPattern: false, intraOpNumThreads: 2 },
});
if (input === '--prefetch') {
  console.log(`depth model ready in ${cacheDir}`);
  process.exit(0);
}
if (!output) process.exit(2);
const { depth } = await estimate(input);
await depth.save(output);
