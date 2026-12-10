# نشر «توثيق» على جوجل بلاي

التطبيق يُنشر كـ **Trusted Web Activity (TWA)**: تطبيق أندرويد صغير يفتح موقع التطبيق بملء الشاشة، بدون شريط متصفح. كل كود التطبيق يبقى هو نفس كود الموقع.

## ما هو جاهز في المستودع

| البند | الملف |
| --- | --- |
| مانيفست كامل (`id`، أيقونات any + maskable، `screenshots`، `categories`) | `manifest.webmanifest` |
| أيقونة maskable بهامش أمان | `icons/icon-maskable-192.png`، `icons/icon-maskable-512.png` |
| سياسة خصوصية (عربي + إنجليزي) | `privacy.html` |
| صورة العرض 1024×500 | `store/feature-graphic.png` |
| لقطات شاشة للموبايل 1080×1920 | `store/screenshot-editor.png`، `store/screenshot-book.png` |
| نشر تلقائي على GitHub Pages مع كل دمج في main | `.github/workflows/pages.yml` |
| إعادة توليد الأيقونات والصور | `node scripts/build-store-assets.mjs` (بعد `npm run build` ومع `npm start` شغّال) |

## الخطوات المتبقية (بالترتيب)

### 1. تفعيل GitHub Pages (مرة واحدة)
Settings ← Pages ← Source: **GitHub Actions**. بعد أول دمج في main يصير التطبيق على:
`https://aboserag925-alt.github.io/tawtheeq/`
وسياسة الخصوصية على: `https://aboserag925-alt.github.io/tawtheeq/privacy.html`

### 2. ملف ربط النطاق (Digital Asset Links)
أندرويد يبحث عن الملف في **جذر النطاق**: `https://<النطاق>/.well-known/assetlinks.json`.
موقع المشروع على `github.io/tawtheeq` ليس في الجذر، فأمامك خياران:

- **أ. مستودع الموقع الشخصي (مجاني):** أنشئ مستودعًا عامًا اسمه `aboserag925-alt.github.io` وضع فيه ملف `.well-known/assetlinks.json` وملفًا فارغًا اسمه `.nojekyll`.
- **ب. نطاق خاص (مثل tawtheeq.app):** اربطه بـ GitHub Pages من الإعدادات، وضع المجلد `.well-known/` في هذا المستودع (سير العمل ينسخه تلقائيًا).

محتوى الملف (يُملأ بعد الخطوة 3):

```json
[{
  "relation": ["delegate_permission/common.handle_all_urls"],
  "target": {
    "namespace": "android_app",
    "package_name": "io.github.aboserag925_alt.tawtheeq",
    "sha256_cert_fingerprints": ["<بصمة SHA-256 من Play Console>"]
  }
}]
```

### 3. بناء ملف AAB بـ Bubblewrap
على جهازك (يحتاج Node.js و JDK 17):

```bash
npm i -g @bubblewrap/cli
bubblewrap init --manifest https://aboserag925-alt.github.io/tawtheeq/manifest.webmanifest
bubblewrap build
```

- اسم الحزمة المقترح: `io.github.aboserag925_alt.tawtheeq` (لا يتغير بعد النشر).
- احتفظ بملف مفتاح التوقيع وكلمة سره في مكان آمن. ضياعه يعني عدم القدرة على تحديث التطبيق إلا عبر Play App Signing.
- أحدث Bubblewrap يستهدف Android 16 (API 36)، وهو المطلوب للتطبيقات الجديدة منذ 31 أغسطس 2026.
- بديل بدون سطر أوامر: [PWABuilder](https://www.pwabuilder.com) ← Package for stores ← Android.

بعد رفع أول AAB في Play Console: Setup ← App integrity ← انسخ **SHA-256 لمفتاح توقيع التطبيق** وضعه في `assetlinks.json`.

### 4. Play Console
- **حساب مطوّر** (رسوم 25$ مرة واحدة) مع التحقق من الهوية.
- **حساب شخصي جديد؟** لازم اختبار مغلق مع **12 مختبر على الأقل لمدة 14 يوم** قبل طلب النشر للعامة.
- **سياسة الخصوصية:** رابط `privacy.html` أعلاه.
- **Data safety:** التطبيق لا يجمع ولا يشارك أي بيانات ← اختر «No» لجمع البيانات. الكاميرا تُستخدم محليًا فقط ولا تُرسل الصور.
- **تصنيف المحتوى:** استبيان IARC، فئة «Utility/Productivity»، لا عنف ولا محتوى للبالغين ولا تفاعل بين المستخدمين ولا مشتريات. المتوقع: للجميع (Everyone / 3+).
- **الجمهور المستهدف:** 13+ أو 18+ (أسهل في المراجعة من اختيار فئة الأطفال).
- **الإعلانات:** لا.

## نصوص صفحة المتجر (مقترحة)

**الاسم (30 حرفًا كحد أقصى):** توثيق — صفحات موثّقة من كتبك

**الوصف القصير (80 حرفًا كحد أقصى):**
قص مقاطع من كتب PDF وصمّم صفحة A4 موثّقة بالغلاف والختم، وصدّرها PNG أو PDF.

**الوصف الكامل:**
«توثيق» أداة عربية لطلاب العلم والباحثين وصنّاع المحتوى لتوثيق النقول من الكتب.

• افتح كتاب PDF أو صورة صفحة، واقتطع المقطع الذي تريده أو انسخ نصّه.
• حرّر صفحة A4: عنوان، متن، اقتباس مظلّل، غلاف الكتاب، اللوجو، الختم، وسطر المصدر برقم الصفحة.
• خطوط عربية جميلة (أميري والقاهرة) مع شريط للتشكيل.
• صدّر الصفحة صورة PNG عالية الدقة أو ملف PDF قابل للبحث، أو شاركها مباشرة.
• سكانر يصحّح منظور تصوير الصفحة بالكاميرا ويحسّن وضوحها.
• يعمل بدون إنترنت بعد أول فتح.
• خصوصيتك محفوظة: لا حسابات، لا إعلانات، ولا يُرفع أي ملف. كل شيء يبقى على جهازك.

**الفئة:** إنتاجية (Productivity) · **البريد:** بريد تواصل للمطوّر (إلزامي في Play Console).
