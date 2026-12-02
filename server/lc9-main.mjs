// Native-only launch. The shared protected HTTP runtime remains the same.
// First setup is explicit; no legacy storage/import can be opened here.
process.env.LC9_NATIVE_ONLY='1';
await import('./lc81-main.mjs');
