// Runs the Python planner in the background so the page stays responsive.
import { loadPyodide } from './vendor/pyodide/pyodide.mjs';

const here = new URL('./', import.meta.url).href;
const plainFetch = self.fetch.bind(self);

// The Python runtime is stored compressed (3.5 MB in place of 9.6 MB) and unpacked here.
self.fetch = async (url, options) => {
  const address = String(url.url || url);
  if (!address.endsWith('pyodide.asm.wasm')) return plainFetch(url, options);
  const packed = await plainFetch(address + '.gz', options);
  if (!packed.ok) return packed;
  return new Response(packed.body.pipeThrough(new DecompressionStream('gzip')), { headers: { 'Content-Type': 'application/wasm' } });
};

const ready = (async () => {
  const py = await loadPyodide({ indexURL: here + 'vendor/pyodide/' });
  const files = await Promise.all(['engine.py', 'planner.py', 'brief.py'].map(async (f) => [f, await (await plainFetch(here + 'py/' + f)).text()]));
  for (const [name, text] of files) py.FS.writeFile('/home/pyodide/' + name, text);
  const season = await (await plainFetch(here + 'data/season.json')).text();
  py.runPython(`
import json, planner, brief
def call(name, args):
    module, function = name.split(".")
    return getattr({"planner": planner, "brief": brief}[module], function)(*json.loads(args))
`);
  const call = py.globals.get('call');
  call('planner.load', JSON.stringify([season]));
  return call;
})();

ready.then(() => postMessage({ ready: true }), (error) => postMessage({ failed: String(error) }));

self.onmessage = async ({ data }) => {
  try {
    const call = await ready;
    postMessage({ id: data.id, out: call(data.fn, JSON.stringify(data.args)) });
  } catch (error) {
    postMessage({ id: data.id, error: String(error) });
  }
};
