# Third-party notices

The offline release contains the following speech models and runtime components. Their licenses apply to the respective files.

| Component | Source and license |
| --- | --- |
| Kokoro-82M v1.1 zh ONNX weights, tokenizer, and `zm_009` preset | [ONNX Community](https://huggingface.co/onnx-community/Kokoro-82M-v1.1-zh-ONNX), based on [Kokoro v1.1 zh](https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh). [Apache 2.0](extension/licenses/Kokoro-model-LICENSE). |
| Supertonic 3 ONNX weights and M1 preset | [Supertone model archive](https://huggingface.co/supertone-oss-archive/supertonic-3). [BigScience Open RAIL-M](extension/models/Supertonic-3/LICENSE). |
| Supertonic 3 inference helper adaptation | Adapted for single-utterance local inference from [Supertone's web example](https://github.com/supertone-oss-archive/supertonic/blob/1e9799e964ea4c0dad7cde993b65c3c813a7b373/web/helper.js). [MIT](extension/licenses/Supertonic-code-LICENSE). |
| ONNX Runtime Web | [Microsoft ONNX Runtime](https://github.com/microsoft/onnxruntime). [MIT license](extension/licenses/onnxruntime-LICENSE) and [third-party notices](extension/licenses/onnxruntime-ThirdPartyNotices.txt). |
| Kokoro JS, Transformers.js, Tokenizers, phonemizer, pinyin-pro | Their license texts accompany the [extension code](extension/licenses/). The Transformers.js bundle omits Mistral3 image-to-text registrations for this release. |

The bundled Supertonic 3 model and voice preset are subject to the **use-based restrictions in Section 5 and Attachment A of its Open RAIL-M license**. The complete license is included in the release at `models/Supertonic-3/LICENSE`. The Kokoro model license and the remaining attribution files are in the release's `licenses/` directory.
