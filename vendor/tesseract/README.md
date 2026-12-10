# Tesseract (OCR عربي محلي)

- tesseract.js 7.0.0 (`dist/tesseract.esm.min.js`, `dist/worker.min.js`) — Apache-2.0 (LICENSE)
- tesseract.js-core 7.0.0: نسخة SIMD + LSTM فقط (`tesseract-core-simd-lstm.js` و`.wasm`) — Apache-2.0
- بيانات العربية `ara.traineddata.gz` من `@tesseract.js-data/ara` 1.0.0 (مجلد `4.0.0_best_int`، أصلها tessdata_best من مشروع Tesseract) — Apache-2.0

كل الملفات تُحمَّل من نفس الموقع وتُخزَّن أوفلاين عبر الـservice worker؛ لا يوجد أي طلب لـCDN.
