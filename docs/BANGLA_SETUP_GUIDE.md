# Genex Performance Portal — সহজ বাংলা সেটআপ গাইড (CTG & DHK)

এই গাইডটা beginner-এর জন্য। কোড/কমান্ড English-এ আছে, ব্যাখ্যা সহজ বাংলায়।

## 1) এই ZIP-টা কী
এই একটাই ZIP-এ পুরো portal আছে (website + data + scripts + backend + docs)।
- `index.html` = main portal
- `data/` = dashboard-এর data (summary/tl/agent JSON)
- `scripts/build_data.py` = Excel থেকে data বানানোর script
- `backend/Code.gs` = Google Apps Script backend
- `docs/` = গাইড

## 2) GitHub-এ আপলোড (GitHub Pages)
1. GitHub.com-এ login করুন।
2. নতুন repository বানান (নাম: `genex-performance-portal` বা যেকোনো নাম)।
   - Real data হলে Private repo ব্যবহার করুন (নিরাপদ)।
3. Repo খুলে **Add file > Upload files** দিন।
4. এই ZIP unzip করে ভিতরের সব ফাইল/folder repo root-এ আপলোড করুন।
   - root-এ `index.html` থাকতে হবে।
5. **Commit changes** দিন।
6. **Settings > Pages**-এ যান।
7. Source: `Deploy from a branch`, Branch: `main`, Folder: `/ (root)` নির্বাচন করে Save করুন।
8. কয়েক মিনিট পরে একটা URL পাবেন (GitHub Pages URL)।

> ফাইল 100টার বেশি হলে: repo clone করে git দিয়ে push করা সহজ (`git add .`, `git commit`, `git push`)।

## 3) Portal খুলে Login
- Admin (demo): username `admin`, password `Admin@123`
- Agent (demo): Genex ID (যেমন `genex.mafuzakhatun`), password `Agent@123`

**নতুন password সেট করতে (নিজের কম্পিউটারে Python লাগবে):**
```bash
python scripts/make_users.py --init --admin-user admin --admin-password "NEW_ADMIN_PASS" --agent-common-password "NEW_AGENT_PASS"
```
এটা `config/users.json` আপডেট করবে। তারপর সেই `users.json` কপি করে repo root-এর `users.json` রিপ্লেস করুন।

একজন agent-এর নিজের password দিতে:
```bash
python scripts/make_users.py --set-agent-password genex.name "PersonalPass"
```

## 4) Excel থেকে আসল Data বানানো (সঠিক/verified উপায়)
আপনার আসল Excel (KPI + raw sheets) থাকলে এইভাবে data বানাবেন:

1. Python install করুন (python.org)।
2. প্রয়োজনীয় package install:
```bash
pip install openpyxl msoffcrypto-tool pillow
```
3. Excel inspect করুন (কোন sheet/column আছে দেখবে):
```bash
python scripts/build_data.py --inspect --input "YOUR_FILE.xlsx" --password "EXCEL_PASSWORD"
```
4. Data build করুন:
```bash
python scripts/build_data.py --input "YOUR_FILE.xlsx" --password "EXCEL_PASSWORD" --photos photos_source --out data
```
5. তৈরি হওয়া `data/` folder GitHub repo-তে আপলোড করে পুরোনো `data/` replace করুন।
6. Browser-এ **Ctrl+F5** (hard refresh) দিন।

> Password কোথাও store করা হয় না। Excel file GitHub-এ commit করবেন না।

## 5) Google Apps Script Backend (Callback / Observation / Requirement / Adjustment)
এটা সেট করলে ফর্মের data সব ডিভাইসে শেয়ার হবে। না করলে data শুধু ওই browser/device-এ থাকবে (local)।

1. Google Drive-এ যান > New > Google Sheets > একটা Sheet খুলুন (নাম দিন: `Genex Portal Backend`)।
2. Sheet-এ **Extensions > Apps Script** খুলুন।
3. `backend/Code.gs` ফাইলের সব কোড কপি করে Apps Script editor-এ paste করুন (পুরোনো কোড মুছে)।
4. Save করুন।
5. **Project Settings (gear icon) > Script properties**-এ যান।
   - `Add script property` দিন: Name = `ADMIN_KEY`, Value = আপনার নিজের secret key (যেমন `MyStrongKey123`).
6. **Deploy > New deployment** দিন।
   - Type: **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Deploy করুন (permission চাইলে Allow দিন)।
7. যে Web app URL পাবেন (শেষে `/exec` থাকবে) সেটা কপি করুন।
8. Portal-এ Admin দিয়ে login করুন > **Settings** পেজে গিয়ে Backend URL বসান > Save > **Test connection** চাপুন।

### Common সমস্যা
- **Failed to fetch**: Deploy করার সময় access "Anyone" দেননি, বা URL `/exec` না। নতুন করে Deploy করুন।
- **Unknown kind**: পুরোনো Code.gs deploy আছে। Code.gs আপডেট করে **Deploy > New deployment** (বা Manage deployments > new version) দিন।
- **Admin key required**: Settings-এ ADMIN_KEY বসান (Script Property-তে যেটা দিয়েছেন একইটা)।

## 6) নতুন মাসের Data আপডেট
প্রতি মাসে:
1. নতুন Excel নিন।
2. `build_data.py` চালিয়ে নতুন `data/` বানান।
3. GitHub-এ `data/` replace করুন।
4. Ctrl+F5 দিন।
(ভবিষ্যতে GitHub Actions দিয়ে auto করা যাবে; এই zip-এ শুধু structure আছে।)

## 7) Android APK (PWA / PWABuilder) — সহজ ধাপ
> আমি এখানে APK build চালিয়ে verify করিনি (এই environment-এ সম্ভব না)। ধাপগুলো standard।

1. আগে portal GitHub Pages-এ publish করুন (HTTPS URL লাগবে)।
2. https://www.pwabuilder.com খুলুন।
3. আপনার GitHub Pages URL দিন > Start।
4. Manifest/Service worker ঠিক আছে কিনা দেখুন।
5. **Package for stores > Android** নির্বাচন করুন।
6. Package ID দিন (যেমন `com.genex.portal`), app name/signing info দিন।
7. **Signing key** download/সংরক্ষণ করুন খুব সাবধানে (হারালে পরের update সমস্যা হবে)।
8. Download করে APK/AAB নিন।
9. ফোনে APK install করুন (Unknown sources allow লাগতে পারে)।

### Browser address bar লুকাতে (TWA assetlinks)
PWABuilder যে `assetlinks.json` দেয়, সেটা আপনার site-এ `/.well-known/assetlinks.json` path-এ রাখতে হবে (repo root-এ `.well-known/assetlinks.json`)। তারপর আবার build/deploy করুন।

## 8) নিরাপত্তা সতর্কতা (খুব গুরুত্বপূর্ণ)
- GitHub Pages public হলে data সবাই দেখতে পারে (client-side login আসল security না)।
- আসল employee/salary/customer data হলে **public repo ব্যবহার করবেন না**।
- নিরাপদ উপায়: Private repo + Cloudflare Pages + Cloudflare Access (email allowlist/SSO), অথবা authenticated API।
- Excel/password/token কখনও GitHub-এ আপলোড করবেন না।

## 9) দ্রুত সমস্যা সমাধান
- **Page পুরোনো দেখাচ্ছে**: Ctrl+F5 / browser cache clear।
- **Data লাগছে না**: `data/summary.json` আছে কিনা দেখুন।
- **Login হচ্ছে না**: `users.json` সঠিক আছে কিনা দেখুন; demo password বদলেছিলেন কিনা মনে করুন।
- **Backend error**: Settings > Test connection দেখুন।
