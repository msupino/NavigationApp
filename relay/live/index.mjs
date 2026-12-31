// What Cloudflare runs. Its main file may export only the handler and the object's class;
// worker.mjs also exports its limits, for the tests.
export { default, Pair } from './worker.mjs';
