# توثيق — تطبيق أندرويد (Trusted Web Activity)

المجلد ده مشروع أندرويد صغير اتولّد بـ Bubblewrap من `manifest.webmanifest`. بيفتح الموقع
`https://aboserag925-alt.github.io/tawtheeq/` بملء الشاشة من غير شريط متصفح.

| البند | القيمة |
| --- | --- |
| اسم الحزمة | `io.github.aboserag925_alt.tawtheeq` (مينفعش يتغير بعد أول رفع) |
| targetSdk / minSdk | 36 / 24 |
| الإصدار | `versionCode 1` · `versionName 1.0.0` |

## البناء على جهازك (JDK 17 + Android SDK)

### 1. مفتاح الرفع (مرة واحدة بس)
احفظ الملف وكلمة السر في مكان آمن، **ومتعملهمش commit أبدًا**:

```bash
cd android
keytool -genkeypair -v -keystore android.keystore -alias upload \
  -keyalg RSA -keysize 2048 -validity 10000
```

### 2. بناء ملف AAB وتوقيعه
**الطريقة الأسهل:**

```bash
npm i -g @bubblewrap/cli
cd android
bubblewrap build        # بيسألك على كلمة سر المفتاح، وبيطلع app-release-bundle.aab
```

**أو بدون Bubblewrap:**

```bash
cd android
./gradlew bundleRelease
jarsigner -keystore android.keystore -signedjar tawtheeq.aab \
  app/build/outputs/bundle/release/app-release.aab upload
```

## البناء على GitHub Actions
سير العمل `Android app (AAB)` بيبني الملف مع كل PR بيعدّل المجلد ده، وتقدر تشغّله يدويًا من تبويب Actions.
لو ضفت الأسرار دي في Settings ← Secrets and variables ← Actions، بيوقّع الملف تلقائيًا:
`ANDROID_KEYSTORE_BASE64` (ناتج `base64 -w0 android.keystore`)، `ANDROID_KEYSTORE_PASSWORD`، `ANDROID_KEY_ALIAS` (`upload`)، `ANDROID_KEY_PASSWORD`.
من غيرها بيطلع ملف غير موقّع، وده بيفيد كفحص إن البناء شغال بس.

## بعد الرفع على Play Console
1. أنشئ التطبيق في Play Console، وارفع الـ AAB على **Internal testing**.
2. من Test and release ← App integrity ← App signing، انسخ **SHA-256 بتاعة مفتاح توقيع التطبيق** (مفتاح جوجل).
3. حطها في `.well-known/assetlinks.json` في مستودع `aboserag925-alt.github.io`، ومعاها بصمة مفتاح الرفع كاحتياطي.

## تحديث الإصدار
زوّد `appVersionCode` و`appVersion` في `twa-manifest.json`، وبعدين شغّل `bubblewrap update`.
