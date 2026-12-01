/* model-viewer 4.3.1 bundles three.js's MeshoptDecoder (its WebAssembly is why _headers
   allows 'wasm-unsafe-eval'), but only enables it after it has loaded the script at
   ModelViewerElement.meshoptDecoderLocation. Its default for that is a CDN, which the
   site CSP blocks. chat-widget.js points the property at this same-origin file, so the
   bundled decoder switches on and Kami's meshopt-compressed GLB loads. Nothing else here. */
