const m=await WebAssembly.compileStreaming(fetch('/wasm/draco_decoder.wasm'));postMessage({exports:WebAssembly.Module.exports(m).length,imports:WebAssembly.Module.imports(m).length});
