# Xaridor — onlayn bozor (Node.js + MongoDB + Telegram)

## 1. Kerakli hisoblar
- **MongoDB Atlas** (bepul M0): mongodb.com/atlas
  1. Klaster yarating.
  2. *Database Access*: foydalanuvchi va parol yarating.
  3. *Network Access*: `0.0.0.0/0` ni ruxsat eting (Render IP si o'zgarib turadi).
  4. *Connect > Drivers* dan ulanish manzilini (`mongodb+srv://...`) oling. Parol maxsus belgilarga ega bo'lsa, URL-kodlang.
- **Telegram bot** (MAJBURIY): @BotFather > /newbot > tokenni oling. Botga /start yozing.
  Chat ID: @userinfobot ga yozing, u sizning ID ingizni aytadi. Guruhga yuborish uchun botni guruhga qo'shing
  (guruh ID si manfiy son bo'ladi). Sotuvchi arizalarini pin qilish uchun botga guruhda xabar pinlash huquqini bering.

## 2. Lokal ishga tushirish
```
npm install
cp .env.example .env      # Windows: copy .env.example .env
# .env ni to'ldiring
npm start
```
Sayt: http://localhost:3000 · Admin: http://localhost:3000/admin.html
Sotuvchi kabineti: http://localhost:3000/seller.html

`MONGODB_URI`, `JWT_SECRET`, `TG_BOT_TOKEN`, `TG_CHAT_ID` bo'lmasa server ishga tushmaydi.
Birinchi ishga tushishda 24 ta namuna mahsulot va admin akkaunt yaratiladi.

Sotuvchi kabinetida Google orqali kirish ishlashi uchun Google OAuth Client ID kerak.
Google Cloud Console'da OAuth Client ID (Web application) yarating, saytingiz manzilini
**Authorized JavaScript origins** ga kiriting (`http://localhost:3000` lokal sinov uchun),
so'ng Client ID'ni `.env` yoki hosting Environment bo'limidagi `GOOGLE_CLIENT_ID` ga yozing.
Google akkaunt emailni o'zi tekshiradi; sayt Google parolini so'ramaydi va tasdiqlash kodini emailga yubormaydi.

## 3. Render ga qo'yish
1. Loyihani GitHub ga yuklang (`.env` ni yuklamang, `.gitignore` da bor).
2. Render > New > Web Service > repozitoriyni tanlang.
   Build Command: `npm install` · Start Command: `npm start`
3. *Environment* bo'limiga `.env.example` dagi hamma qiymatlarni kiriting.
   `GOOGLE_CLIENT_ID` ni yaratilgan OAuth Web Client ID bilan to'ldiring.
4. Baza Atlas da turgani uchun Render da disk kerak emas.
5. Bepul tarifda sayt 15 daqiqa so'rovsiz qolsa uxlaydi. UptimeRobot / cron-job.org dan
   `https://xaridor.onrender.com/api/health` manziliga har 5 daqiqada GET so'rov yuboring (bitta so'rov o'tib ketsa ham sayt uxlamaydi).
   Sayt va baza ishlayotgan bo'lsa `200 {"ok":true}`, baza ishlamasa `503` qaytadi, shuning uchun cron xizmatida xato haqida bildirishnomani yoqing.
6. Render > *Settings* > *Health Check Path* ga `/api/health` yozing: yangi versiya tayyor bo'lgachgina ishga tushadi.
7. Bepul tarifda oyiga jami 750 soat beriladi va u workspace'dagi barcha bepul servislarga umumiy. Bitta sayt doim uyg'oq tursa
   oyiga 744 soatgacha sarflaydi, shuning uchun shu workspace'da boshqa bepul servisni doimiy ishlatmang.
8. Rasmlar yuklashdan oldin brauzerda kichraytiriladi (mahsulot 1000px, slayd 1600px) va xaridor brauzerida saqlanadi.

## 4. Telegram
- Xaridorlar `/start` bilan mahsulotlar katalogi, nom bo'yicha qidiruv va yordam menyusini oladi. Katalog va qidiruv natijalari raqamlangan inline tugmalar bilan ko'rsatiladi; mahsulot tanlanganda tafsiloti chiqadi va "Saytda sotib olish" aniq mahsulot sahifasini ochadi. Sayt manzili `.env` dagi ixtiyoriy `PUBLIC_SITE_URL` dan, Render'da esa `RENDER_EXTERNAL_URL` dan olinadi. Oddiy xaridor menyusida admin yoki sotuvchi amallari ko'rsatilmaydi.
- Admin va sotuvchilar ham botdan oddiy xaridordek foydalanadi: `/start` hammaga bir xil do'kon menyusini ochadi, faqat menyu oxirida **Admin bo'limi** (admin uchun) yoki **Sotuvchi bo'limi** (sotuvchi uchun; ikkalasi bo'lsa ikkalasi) tugmasi turadi. Bo'lim ichida menyu oxiridagi **Do'kon menyusi** tugmasi xaridor menyusiga qaytaradi. Do'kon menyusida yozilgan oddiy matn mahsulot qidiruvi deb olinadi; admin buyruqlari (`/report`, `/promos`, `/user` va h.k.) va bo'lim tugmalari istalgan payt ishlaydi.
- Telegram Bot API 9.4+ qo'llaydigan `icon_custom_emoji_id` va `style` maydonlari Reply hamda inline tugmalarda ishlatiladi. Ranglar sayt palitrasiga mos: asosiy amal (Mahsulotlar, Saytda xarid qilish) anor qizili, tasdiq yashil, qolgan tugmalar saytdagi oq tugmalar kabi rangsiz; ko'k rang ishlatilmaydi.
- Server ishga tushganda bot profilini saytga moslaydi: nom, qisqa va to'liq tavsif, buyruqlar menyusi (xaridor va admin uchun alohida) hamda `assets/bot-avatar.jpg` avatari (sayt logotipi va atlas naqshi). Telegram limitlari sababli ular faqat matn yoki rasm o'zgarganda qayta yuboriladi.
- Bot xabarlari va tugmalaridagi emojilar sayt ikonlari uslubida (anor fon, za'faron chiziq): `assets/bot-emoji/*.png` (100×100). Server ulardan botning o'z custom emoji to'plamini yaratadi (egasi `TG_ADMIN_ID`) va ID larni bazada saqlaydi; rasm o'zgarsa yangi to'plam yaratilib, eskisi o'chiriladi. To'plam hali tayyor bo'lmasa oddiy emojilar ko'rinadi.
- Bot xabarlari qalin sarlavha, nusxalanadigan `kod` (ID, telefon, promokod), chiziqli eski narx va yig'iladigan tavsif bilan formatlanadi. Kodda `<b>`, `<i>`, `<code>`, `<s>`, `<a href>`, `<blockquote>` belgilari ishlatiladi va `tgCall` ularni Telegram entity larga aylantiradi; foydalanuvchi kiritgan matn `tgEsc()` dan o'tkaziladi. Tugma ranglari: qizil — asosiy amal, yashil — ijobiy/qidiruv, rangsiz — orqaga va yordamchi.
- Xaridor botga mahsulot nomini shunchaki yozsa, saytdagi qidiruv (transliteratsiya, xatoni tuzatish) bilan topiladi; bir chatdan daqiqasiga 12 ta qidiruvgacha.
- Sotuvchi mahsuloti buyurtma qilinsa, faqat tegishli sotuvchiga; saytning o'z mahsuloti buyurtma qilinsa admin Telegramiga yuboriladi. Aralash savatda xabarlar tegishli qismlarga ajratiladi. Telegram vaqtincha ishlamasa, buyurtma yo'qolmaydi: server uni belgilab qo'yadi va har daqiqada qayta yuboradi. Sotuvchi Telegramini ulab olmaguncha uning mahsulotiga buyurtma berish bloklanadi.
- Sotuvchi botda faqat o'ziga tegishli mahsulot va buyurtmalarni boshqaradi; admin buyruqlari va tugmalari sotuvchi chatiga yuborilmaydi. **Mahsulot ID** va **Buyurtma ID** tugmalari orqali yozuvni qidiradi. Mahsulotni faollashtirish/yashirish, nomi, kategoriya IDsi, narxi, eski narxi, ombori, tavsifi, teglari va rasmini o'zgartirish mumkin. Matnli tahrir formati: `Nomi | Kategoriya ID | Narxi | Eski narxi | Ombor | Tavsif | Teglar (ixtiyoriy)`; rasm uchun JPG, PNG yoki WebP yuboring (5 MB gacha).
- Sotuvchi saytdagi kabinetda ham buyurtmani `XR1234567` IDsi bilan qidirib holatini o'zgartiradi, mahsulotni ID bo'yicha topadi, tahrirlaydi va faollashtiradi/yashiradi. Aralash savatdagi buyurtma holati umumiy bo'lgani uchun sotuvchi statusni almashtirsa butun buyurtma holati yangilanadi.
- Yangi sotuvchi arizasi `TG_CHAT_ID` chatiga inline **Tasdiqlash/Rad etish** tugmalari bilan yuboriladi va pin qilinadi. Guruhda tugmalarni ishlatish uchun `TG_ADMIN_ID` ga adminning shaxsiy Telegram ID sini yozing; botga guruhda xabar pinlash huquqini bering.
- Admin panelda "Telegramni tekshirish" tugmasi sinov xabarini yuboradi,
  statistikada yuborilmay qolgan buyurtmalar soni ko'rinadi.
- Admin botdagi **Foydalanuvchini qidirish** yoki **Buyurtmani qidirish** tugmasi orqali foydalanuvchini telefon/7 belgili ID bilan, buyurtmani esa `XR1234567` raqami bilan topadi. Buyurtma holatini botdagi tugmalar orqali o'zgartirish, foydalanuvchi ma'lumotlari va so'nggi buyurtmalarini ko'rish, hisobini bloklash yoki blokdan chiqarish mumkin. `/report today|week|month` savdo hisobotini, `/messagestats` esa ommaviy xabar kampaniyalari bo'yicha saytga yetkazilgan va o'qilgan xabarlar sonini ko'rsatadi. `/help` barcha buyruqlarni ko'rsatadi.
- Bot admini `/promos` bilan promokodlarni ko'radi, `/addpromo` bilan yangi kod qo'shadi; bot tugmalari orqali kodni yoqish/o'chirish va o'chirish mumkin. Kod formati: `KOD percent|fixed MIQDOR SANA|- JAMI|- USER|- MIN|-`; masalan, `BAHOR10 percent 10 2027-03-31 100 1 200000`. `MIN` — minimal savdo summasi, `JAMI` — umumiy qo'llashlar soni, `USER` — bir foydalanuvchiga limit.
- Buyurtma holati o'zgarganda foydalanuvchiga xabarlar bo'limida bildirishnoma saqlanadi. Admin paneldagi **Xabar yuborish** bo'limidan ism, telefon yoki ID bilan foydalanuvchini topib shaxsiy xabar yuborish mumkin. Telegram botda foydalanuvchini qidirib, **Xabar yuborish** tugmasi bilan `Sarlavha | Xabar matni` formatida shaxsiy xabar jo'natish mumkin. `/broadcast` barcha saytdagi foydalanuvchilarga ommaviy xabar tayyorlaydi; bot yuborishdan oldin qabul qiluvchilar soni va matnni ko'rsatib tasdiq so'raydi. Ommaviy xabar saytning xabarlar qutisiga saqlanadi; shu sababli "yetkazildi" soni saytdagi qutiga muvaffaqiyatli saqlangan xabarlarni, "o'qildi" esa foydalanuvchi xabarni ochganini bildiradi. `/cancel` joriy amalni bekor qiladi. Foydalanuvchi qayta kirganda o'qilmagan xabar haqida ekran chetida bildirishnoma ko'radi va uni bosib aynan shu xabarni ochadi; xabarlar ro'yxatidagi sarlavha ham alohida oynada xabarni ochadi.
- Foydalanuvchi parolni unutsa, saytdagi support tugmasi orqali [@habibullayev_28](https://t.me/habibullayev_28) ga murojaat qiladi. Botda foydalanuvchini topgach, admin vaqtinchalik parol berishi mumkin; asl parol ko'rinmaydi va user vaqtinchalik parol bilan kirgach yangisini o'rnatishi shart.
- Bot qidiruviga ruxsat berilgan adminning shaxsiy Telegram akkaunt ID sini `TG_ADMIN_ID` ga kiriting. Guruhda sotuvchi arizasi tugmalarini bosish uchun ham shu ID ishlatiladi.

- **Admin kirishi ikki bosqichli:** paroldan keyin bot `TG_ADMIN_ID` ga 8 xonali kod yuboradi (5 daqiqa amal qiladi). Shu sababli admin botga oldindan `/start` yozgan bo'lishi shart; aks holda admin panelga kirib bo'lmaydi. Admin sessiyasi 12 soat davom etadi.
- Tasdiqlangan sotuvchini admin paneldagi **Sotuvchilar** bo'limidan bloklash mumkin: kabineti va bot huquqlari yopiladi, mahsulotlari yashiriladi, hali yuborilmagan buyurtmalari esa `TG_CHAT_ID` ga keladi. Blokdan chiqarilganda mahsulotlari qaytadi.

- Xaridor telefonini bepul tasdiqlaydi: saytdagi Profil > **Telegram orqali tasdiqlash** botni ochadi, xaridor **Raqamni ulashish** ni bosadi, bot raqam yuboruvchining o'ziniki va saytdagi raqam bilan bir xil ekanini tekshiradi. Tasdiqlash ixtiyoriy; tasdiqlangan xaridorga buyurtma holati Telegramda keladi, admin buyurtmada "tasdiqlangan" belgisini ko'radi, botda **Buyurtmalarim** ishlaydi.
- Botda buyurtmani bekor qilish, parolni yangilash va promokodni o'chirish ikkinchi tugma bilan tasdiqlanadi. Sotuvchi botni bloklagan bo'lsa, uning buyurtmasi `TG_CHAT_ID` ga keladi.

### Mini App (`/tg/`)
- Bot menyusidagi **Do'kon** tugmasi, `/start` dagi va mahsulot kartasidagi "Sotib olish" tugmalari Mini App'ni ochadi. Admin va sotuvchilar ham undan oddiy xaridor sifatida foydalanadi (menyu tugmasi hammada bir xil).
- Mini App faqat sayt manzili `https://` bo'lganda yoqiladi (Render'da avtomatik). Dizayn iOS "Liquid Glass" uslubida: shisha qatlamlar, katta sarlavhalar, suzuvchi tab bar (Do'kon, Qidiruv, Savat, Buyurtmalar), Telegramdan olingan yorug'/qorong'i mavzu, haptik javob.
- Kirish: ilova Telegram `initData` ni `POST /api/tg/session` ga yuboradi, server imzoni bot tokeni bilan tekshiradi (24 soat amal qiladi) va saytning odatiy tokenini beradi. Parol so'ralmaydi.
- Buyurtma va buyurtmalar tarixi uchun xaridor Telegram raqamini bir marta ulashadi: saytda shu raqamli akkaunt bo'lsa unga ulanadi, bo'lmasa yangi akkaunt ochiladi (faqat +998 raqamlar). Savat, promokod, xaritadan manzil tanlash va to'lov usuli saytdagi `/api/orders` qoidalari bilan ishlaydi.
- Xarita (sayt va Mini App): Leaflet 1.9.4 tashqi CDN dan emas, `public/vendor/leaflet/` dan yuklanadi (BSD-2 litsenziya). Kataklar OpenStreetMap dan olinadi; u xato bersa yoki 8 soniyada yuklanmasa, avtomatik Esri xaritasiga o'tiladi.
- `/tg` sahifalari Telegram ichida iframe'da ochilishi uchun `frame-ancestors` CSP bilan beriladi; qolgan sahifalarda `X-Frame-Options: DENY` saqlanadi.

## 5. Sayt qidiruvi
- Qidiruv Node.js/Express backend'da MongoDB'dagi faol mahsulot nomi, kategoriya, tavsif va teglari bo'yicha ishlaydi. Matn kichik harfga o'tkaziladi, apostroflar me'yorlanadi, o'zbek lotin/kirill transliteratsiyasi va trigram fuzzy ballari qo'llanadi. Fuzzy va semantik ro'yxatlar Reciprocal Rank Fusion bilan birlashtirilib, sotuv, reyting va ombor holati bilan tartiblanadi. Semantik chegara nisbiy: embeddingli mahsulotlar 20 tadan ko'p bo'lsa, mahsulot shu so'rov bo'yicha katalog o'rtachasidan aniq yuqori bo'lishi kerak (o'rtacha + max(1.5σ, eng yuqori farqning yarmi)), chunki Gemini va OpenAI o'xshashlikni turli shkalada beradi. Semantik qatlam ishlaganda zaif fuzzy moslik (0.4 dan past) faqat semantik tasdiqlansa natijaga kiradi.
- AI qatlami ikki provayderda ishlaydi. `GEMINI_API_KEY` bo'lsa Google Gemini ishlatiladi: embedding uchun `gemini-embedding-001` (1536 o'lcham, normallashtiriladi), so'rovni tuzatish uchun `gemini-3.5-flash-lite`. Bepul kalitni https://aistudio.google.com/apikey sahifasidan Google akkaunt bilan olish mumkin; bepul tarifda kunlik limit bor. Modellarni `GEMINI_EMBEDDING_MODEL` va `GEMINI_LLM_MODEL` bilan almashtirish mumkin. Gemini kaliti bo'lmasa `OPENAI_API_KEY` bilan `text-embedding-3-small` va `gpt-4o-mini` ishlatiladi.
- So'rov embeddingi 30 kunlik keshga yoziladi (model nomi bilan, provayder almashsa eski vektorlar ishlatilmaydi); mosligi past natija bo'lsa LLM faqat zaxirada so'rovni tuzatadi va tuzatish 30 kun keshlanadi. LLM ishlamasa fuzzy natija ishlashda davom etadi.
- Kalitlarni faqat hostingdagi Environment yoki lokal `.env` faylga kiriting, ular frontendga chiqarilmaydi. Embedding uchun mahsulot nomi, kategoriya, tavsif va teglar, qidiruv vaqtida esa foydalanuvchi so'rovi tanlangan provayderga yuboriladi; Gemini bepul tarifida Google bu matnlardan o'z xizmatlarini yaxshilash uchun foydalanishi mumkin. Kalit bo'lmasa yoki AI vaqtincha ishlamasa qidiruv fuzzy rejimda ishlaydi va mahsulot baribir saqlanadi. Embeddingi yo'q yoki boshqa modelda yaratilgan mahsulotlarni server ishga tushganda va har 30 daqiqada avtomatik indekslaydi, shuning uchun provayder almashganda qo'lda hech narsa qilish shart emas.
- `npm run search:backfill` skripti faqat OpenAI uchun (`OPENAI_API_KEY` va `MONGODB_URI` kerak); Gemini bilan server indeksni o'zi to'ldiradi.
- Natijasiz qidiruvlar MongoDB `searchQueries` to'plamida kunlik hisoblagich bilan yoziladi va 90 kundan keyin tozalanadi. Qidiruv natijasi bo'lmasa tasodifiy mahsulot ko'rsatilmaydi; yaqin nom takliflari va LLM tuzatishi mavjud bo'lsa ko'rsatiladi.
- `npm test` qidiruvni transliteratsiya, typo/fuzzy, semantik qatlamni almashtiruvchi test embeddinglari, threshold, ranking va 5 000 mahsulotlik lokal benchmark bilan tekshiradi. Test vektorlari OpenAI modelining real sifati yoki API latency'sini o'lchamaydi.

## 5. Moslash
- Sotuvchilar `/seller.html` sahifasida Google orqali kiradi; yangi sotuvchi do'kon ma'lumotlarini to'ldirib ariza yuboradi. Google emailni tasdiqlaydi, admin panel yoki Telegramdagi inline tugma orqali admin arizani faollashtiradi. Tasdiqlangach sotuvchi kabinetidagi Telegram ulash havolasini ochib botda **Start** bosadi; parol so'ralmaydi. Ulangan Telegram akkauntiga o'z mahsulotlarining buyurtmalari boradi.
- Banner slaydlari admin panelning **Slaydlar** bo'limida boshqariladi; JPG, PNG yoki WebP (5 MB gacha) yuklash mumkin.
- Promokodlar admin panelning **Promokodlar** bo'limida ham boshqariladi. Foizli yoki belgilangan summadagi chegirma, tugash sanasi, jami va foydalanuvchi boshiga limit hamda minimal savdo summasi sozlanadi.
- Faqat akkauntiga tegishli buyurtmada mahsulot bor va buyurtma holati **Yetkazildi** bo'lgan foydalanuvchi baho va sharh yubora oladi. Sharh admin paneldagi **Sharhlar** bo'limida tasdiqlangandan keyin ommaga ko'rinadi. Bir foydalanuvchi har bir mahsulotga bitta sharh qoldiradi.
- Foydalanuvchi buyurtmalarida holatlar bosqichma-bosqich ko'rsatiladi. **Qayta xarid qilish** oldingi buyurtmadan omborda bor mahsulotlarni savatga qo'shadi.
- Buyurtma berishda foydalanuvchi xaritadan yetkazib berish nuqtasini belgilaydi yoki brauzer ruxsati bilan joriy joylashuvini aniqlaydi. Hudud/qishloq nomi avtomatik to'ldiriladi, koordinata buyurtmada saqlanadi va mijoz hamda sotuvchiga xaritada ochish havolasi ko'rsatiladi.
- Brend nomi: `public/index.html`, `public/admin.html`, `public/logo.svg`.
- Ranglar: `public/style.css` boshidagi `:root`. Atlas naqshi: `public/ikat.svg`. Shrift (Onest) saytning o'zida: `public/fonts`.
- Dastlabki promokodlar bazaga bir marta XARID10 va YANGI5 sifatida qo'shiladi; keyin admin panel yoki Telegram botdan boshqariladi. XARID10 faqat akkauntning birinchi buyurtmasida va bir marta amal qiladi.
- Ikonlar: `public/icons.js`. Admin panelda mahsulotga ro'yxatdan ikon tanlanadi.
- Mahsulot qo'shish yoki tahrirlashda 5 MB gacha JPG, PNG va WebP rasmlarni yuklash mumkin; ular MongoDB da saqlanadi.

## Cheklovlar
- Onlayn to'lov (Payme, Click, Uzum Bank) ulanmagan: to'lov usuli buyurtmada saqlanadi, xolos.
- Mahsulot rasmlari ixtiyoriy; rasm yuklanmagan mahsulotlarda ikon ko'rsatiladi.
