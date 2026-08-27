# LINE Bot → Google Drive (ส่วนที่ 1)

บอทนี้ทำหน้าที่: ฟังข้อความ/รูปในกลุ่ม LINE → เซฟขึ้น Google Drive โดยจัดโฟลเดอร์เป็น

```
LineBotData/
  <ชื่อกลุ่ม>/
    2026-08-24/
      2026-08-24T10-15-00-000Z_สมชาย_text.txt
      2026-08-24T10-16-02-000Z_สมหญิง_image.jpg
      2026-08-24T10-16-02-000Z_สมหญิง_image.meta.txt
```

---

## ขั้นตอนที่ 1: สร้าง LINE Messaging API Channel

1. ไปที่ https://developers.line.biz/console/ แล้วล็อกอินด้วยบัญชี LINE
2. สร้าง **Provider** ใหม่ (ถ้ายังไม่มี)
3. ในหน้า Provider กด **Create a Messaging API channel**
4. กรอกชื่อ/หมวดหมู่ ให้เสร็จ
5. เข้าไปที่ channel ที่สร้าง → แท็บ **Messaging API**
   - เลื่อนหา **Channel access token** → กด Issue เพื่อสร้าง token (เก็บไว้ ใช้เป็น `LINE_CHANNEL_ACCESS_TOKEN`)
   - แท็บ **Basic settings** → หา **Channel secret** (เก็บไว้ ใช้เป็น `LINE_CHANNEL_SECRET`)
6. ในแท็บ Messaging API:
   - **ปิด** Auto-reply messages และ Greeting messages (ไม่งั้นบอทจะทักตอบกวนในกลุ่ม)
   - **เปิด** Use webhook = ON
   - Webhook URL ใส่ทีหลัง (หลังจาก deploy เสร็จในขั้นตอนที่ 4)
7. เพิ่มบอทเข้ากลุ่ม LINE ที่ต้องการเก็บข้อมูล (ค้นหาจาก Bot basic ID หรือสแกน QR code ในหน้า channel)
   - ต้องเปิด **Allow bot to join group chats** ในแท็บ Messaging API ก่อนถึงจะเพิ่มเข้ากลุ่มได้

## ขั้นตอนที่ 2: สร้าง Google Cloud Project + Service Account

1. ไปที่ https://console.cloud.google.com/ → สร้างโปรเจกต์ใหม่ (เช่น `line-drive-bot`)
2. เปิดใช้งาน API สองตัว: ไปที่ **APIs & Services > Library** แล้วค้นหาและ Enable:
   - **Google Drive API**
   - **Cloud Run API**
3. สร้าง Service Account: **IAM & Admin > Service Accounts > Create Service Account**
   - ตั้งชื่อ เช่น `line-bot-drive`
   - ไม่ต้องให้สิทธิ์ระดับโปรเจกต์ใดๆ (สิทธิ์เข้า Drive จะให้ผ่านการแชร์โฟลเดอร์แทน) กด Done
4. เปิด service account ที่สร้าง → แท็บ **Keys** → **Add Key > Create new key** → เลือก JSON → ดาวน์โหลดไฟล์ (เก็บไว้ดีๆ ห้ามหลุด เพราะเข้าถึง Drive ได้)
5. เปิดไฟล์ JSON ที่ดาวน์โหลด หา field `client_email` (หน้าตาเช่น `line-bot-drive@line-drive-bot.iam.gserviceaccount.com`) — เก็บอีเมลนี้ไว้ใช้ขั้นต่อไป

## ขั้นตอนที่ 3: สร้างและแชร์โฟลเดอร์ Google Drive

1. ไปที่ Google Drive ของคุณ สร้างโฟลเดอร์ใหม่ เช่น `LineBotRoot`
2. คลิกขวา > Share > ใส่อีเมล `client_email` จากขั้นตอนที่ 2 ข้อ 5 ตั้งสิทธิ์เป็น **Editor**
3. เปิดโฟลเดอร์นั้น ดู URL เช่น `https://drive.google.com/drive/folders/1AbCдEfGhIjK...`
   → ส่วนหลัง `/folders/` คือ `GOOGLE_DRIVE_ROOT_FOLDER_ID`

## ขั้นตอนที่ 4: Deploy (เลือกวิธีใดวิธีหนึ่ง)

### วิธี A: Render (ไม่ต้องผูกบัตรเครดิต) — แนะนำถ้าไม่อยากผูกบัตร

1. Push โฟลเดอร์นี้ขึ้น GitHub repo (ต้องมี `Dockerfile` อยู่ที่ root ของ repo ตามที่ให้มา)
2. ไปที่ https://dashboard.render.com/ → สมัคร/ล็อกอิน (ไม่ต้องใส่บัตร)
3. กด **New > Web Service** → เลือก repo ที่ push ไว้
4. Render จะเจอ `Dockerfile` เองอัตโนมัติ (เลือก Environment = Docker)
5. เลือก **Instance Type = Free**
6. ใส่ Environment Variables (ในหน้า Settings > Environment):
   - `LINE_CHANNEL_ACCESS_TOKEN`
   - `LINE_CHANNEL_SECRET`
   - `GOOGLE_DRIVE_ROOT_FOLDER_ID`
   - `GOOGLE_SERVICE_ACCOUNT_JSON` (วางเนื้อหาไฟล์ JSON ทั้งไฟล์ลงไปเลย)
7. กด **Create Web Service** — Render จะ build และ deploy ให้ ได้ URL เช่น `https://line-drive-bot.onrender.com`

**ปัญหา cold start:** Free tier ของ Render จะ sleep service หลังไม่มี request 15 นาที รอบถัดไปที่ตื่นใช้เวลา 30-50 วินาที ซึ่งอาจทำให้ LINE ส่ง webhook มาแล้วบอทตอบช้า/timeout ได้ วิธีแก้ฟรีๆ คือใช้บริการ ping URL ทุก 10 นาที เช่น https://cron-job.org (ฟรี) ตั้งให้ยิง GET ไปที่ `https://line-drive-bot.onrender.com/` (route สุขภาพที่มีอยู่แล้วในโค้ด) เพื่อกันไม่ให้ sleep ในช่วงเวลาที่คาดว่าจะมีคนใช้งานกลุ่ม

### วิธี B: Google Cloud Run (ต้องผูกบัตร แต่เสถียรกว่า)

ติดตั้ง [gcloud CLI](https://cloud.google.com/sdk/docs/install) แล้วรัน:

```bash
gcloud auth login
gcloud config set project <PROJECT_ID>

# build + deploy จาก source โดยตรง (gcloud จะ build Docker image ให้เอง)
gcloud run deploy line-drive-bot \
  --source . \
  --region asia-southeast1 \
  --allow-unauthenticated \
  --set-env-vars LINE_CHANNEL_ACCESS_TOKEN="xxxx" \
  --set-env-vars LINE_CHANNEL_SECRET="xxxx" \
  --set-env-vars GOOGLE_DRIVE_ROOT_FOLDER_ID="xxxx" \
  --set-env-vars GOOGLE_SERVICE_ACCOUNT_JSON="$(cat /path/to/service-account.json | tr -d '\n')"
```

หลัง deploy เสร็จ gcloud จะพิมพ์ **Service URL** ออกมา เช่น
`https://line-drive-bot-xxxxxxxx-as.a.run.app`

> เหตุผลที่ไม่ใส่ค่าลับพวกนี้ไว้ใน Dockerfile หรือ commit ลง git: เพื่อไม่ให้ token/key หลุดไปกับซอร์สโค้ด ถ้าอยากจัดการให้เป็นระเบียบกว่านี้ภายหลัง ใช้ **Secret Manager** ของ Google Cloud แทนได้

## ขั้นตอนที่ 5: ผูก Webhook URL กลับเข้า LINE

1. กลับไปที่ LINE Developers Console > channel ของคุณ > แท็บ Messaging API
2. ใส่ **Webhook URL** = `<URL จากขั้นตอนที่ 4 ไม่ว่าจะเป็น Render หรือ Cloud Run>/webhook`
3. กด **Verify** — ควรขึ้น Success (ถ้า error ตรวจสอบว่า deploy สำเร็จและ endpoint `/webhook` ตอบ 200 จริง)

## ทดสอบ

ส่งข้อความหรือรูปเข้ากลุ่มที่มีบอทอยู่ แล้วเช็คโฟลเดอร์ `LineBotRoot/LineBotData/...` ใน Drive — ควรเห็นไฟล์ขึ้นภายในไม่กี่วินาที

ดู log แบบ real-time ได้ด้วย:
```bash
gcloud run services logs tail line-drive-bot --region asia-southeast1
```

---

## รันทดสอบในเครื่องตัวเองก่อน deploy (แนะนำ)

```bash
npm install
cp .env.example .env   # แล้วกรอกค่าให้ครบ
npm start
```

จากนั้นใช้ [ngrok](https://ngrok.com/) หรือ Cloudflare Tunnel เปิด tunnel ชั่วคราวมาที่ `localhost:8080` เพื่อทดสอบ webhook จริงก่อนค่อย deploy ขึ้นคลาวด์

---

## ขั้นต่อไป

ส่วนนี้ยังไม่รวม: การเชื่อมกับ Mac mini (local AI) และระบบค้นหาข้อมูลที่เก็บไว้ — จะต่อยอดเป็นส่วนที่ 2 และ 3 ทีหลัง โครงสร้างไฟล์ใน Drive ที่ทำไว้ (แยกตามกลุ่ม/วัน + มี timestamp ในชื่อไฟล์) ถูกออกแบบมาให้ส่วนค้นหาในอนาคตดึงมาใช้งานต่อได้ง่าย
"# hometybot" 
